# changeOwnerModal

An Aura host that opens Salesforce's **native Change Owner panel** on behalf of an LWC, on desktop and mobile. If the panel can't open, the host tells the LWC, so the click never fails silently.

LWC has no API for the Change Owner panel. It's accessible, mobile-correct, queue-aware and enforces transfer rules, so it's worth reaching. The panel is opened with `force:showPanel`, whose change-owner content is `INTERNAL` access and can't be referenced from a component namespace. This host builds the descriptor at runtime, which the compiler never sees and the runtime resolves fine.

> **Unsupported by contract.** This uses internal Salesforce events that can change without notice. Test on every release. Validated against Winter '27 (API 68) only.

## What's in the repo

| Path (under `force-app/main/default`) | What it is |
| --- | --- |
| `aura/changeOwnerModal` | The Aura host that opens the native panel |
| `lwc/changeOwnerLauncher` | A small demo button for record pages that calls the host |
| `messageChannels/Native_Modal_Bridge` | The Lightning Message Channel they talk over |

## Quick start

1. Deploy the three pieces together:

   ```
   sf project deploy start --source-dir force-app/main/default/messageChannels/Native_Modal_Bridge.messageChannel-meta.xml --source-dir force-app/main/default/aura/changeOwnerModal --source-dir force-app/main/default/lwc/changeOwnerLauncher --target-org <org>
   ```

2. In Lightning App Builder, add **changeOwnerModal** to a record page. It renders nothing. You can add it to an app's utility bar instead, but turn on **Start automatically** there. Without that, the host doesn't load until someone clicks the item.
3. Add **Change Owner Launcher (Demo)** to the same record page, then save and activate.
4. Open a record and click **Change Owner**.

If you see a warning toast instead of the native panel, the host isn't on the page or the panel didn't open. The toast says which.

## What doesn't work

- `sforce.one.changeOwner()`: Salesforce1-era, not available in LEX desktop or most mobile contexts.
- Navigating to the quick action URL (`/lightning/action/quick/...`): full page navigation, not a panel.
- `lightning-record-form` / `lightning:recordEditForm`: edits a field, with no User/Queue picker, queue rules or transfer handling.
- Building your own modal: the honest option, but you inherit the polymorphic picker, queue support and mobile layout.
- Referencing the literal descriptor fails to compile:

```
Access to EVENT markup://force:changeOwnerContent with access INTERNAL
is not allowed from namespace c
```

## Architecture

```
LWC (caller)                          Aura host
   |                                      |
   |<-------- changeOwner.hostReady ------|  once, on first render
   |                                      |
   |--------- changeOwner.launch -------->|
   |<-------- changeOwner.ack ------------|
   |                                      |-- force:showPanel
   |                                      |   (native panel / mobile canvas)
   |<-------- changeOwner.fallback -------|  only if it didn't render
   |-- show an error                      |
```

The LWC has to know whether a host is present, because `fire()` succeeds even when nothing renders. `ack` confirms the launch landed, a timeout catches a missing host, and `fallback` is the host saying the panel never appeared. `hostReady` is an optional early hint: an LWC that loads after the host will miss it, so don't rely on it.

The cost: **an Aura component sits on your page permanently.**

The channel is `APPLICATION` scope, so every subscriber sees every message. The host reacts only to `changeOwner.launch`, and callers use `sourceId` to pick out their own replies.

### Message channel fields

| Field | Purpose |
| --- | --- |
| `eventType` | `changeOwner.hostReady` / `launch` / `ack` / `fallback` |
| `sourceId` | Unique ID of the caller. The host echoes it in `ack` and `fallback`. `hostReady` has none |
| `payload` | On `launch`: `recordId`, `sObjectName`, `supportQueues`, and optionally `recordName` |

The channel is named `Native_Modal_Bridge__c`. It's generic on purpose: the event prefix says which modal is meant, so other hosts can share it. To use your own channel, change the name in [changeOwnerModal.cmp](force-app/main/default/aura/changeOwnerModal/changeOwnerModal.cmp) and in the LWC import.

## How the host works

- **Descriptors by concatenation.** `force:changeOwnerContent`, `force:changeOwnerSubmit` and `ui:notify` are assembled from string pieces. Don't inline them.
- **Record name.** `force:recordData` (`COMPACT` layout) resolves a human-readable name for the panel title when the LWC doesn't send `recordName`.
- **One panel, even with several hosts.** Every loaded host hears every launch. They share one `currentLaunch`, so only the first one opens the panel, and a late timeout from launch 1 can't cancel launch 2.
- **Queues.** `entities` is `User` only; `Group` (Queue) is added when the caller reports `supportQueues` (polymorphic `OwnerId`, e.g. Case, Lead).
- **Open check.** `fire()` succeeds even if the panel never opens, so the host passes an `onCreate` callback, which Salesforce calls when it creates the panel. If that hasn't happened after 10s, the host publishes `changeOwner.fallback`. The name lookup gets 5s.
- **Don't search the page instead.** With Lightning Web Security off, Lightning Locker hides Salesforce's own elements from the host, so looking for the panel's CSS class reports a failure even when it opened.

## LWC side

The full working example is [changeOwnerLauncher](force-app/main/default/lwc/changeOwnerLauncher/changeOwnerLauncher.js). The core of it:

```js
import { publish, subscribe, APPLICATION_SCOPE, MessageContext } from 'lightning/messageService';
import BRIDGE from '@salesforce/messageChannel/Native_Modal_Bridge__c';

// In connectedCallback
this.subscription = subscribe(this.messageContext, BRIDGE, (message) => this.handleMessage(message), {
  scope: APPLICATION_SCOPE
});

// On click: start the timer, then publish
this.ackTimer = setTimeout(() => this.showProblem(), 1000);
publish(this.messageContext, BRIDGE, {
  eventType: 'changeOwner.launch',
  sourceId: this.sourceId,
  payload: { recordId, sObjectName, supportQueues }
});

handleMessage(message) {
  if (message?.sourceId !== this.sourceId) return;
  if (message.eventType === 'changeOwner.ack') clearTimeout(this.ackTimer);
  if (message.eventType === 'changeOwner.fallback') this.showProblem();
}
```

The demo works out `supportQueues` from `getObjectInfo`, by checking whether `OwnerId` can point at `Group`. If something goes wrong it shows a toast. There's no replacement modal in this repo, but `showProblem` is where you'd open your own.

### From a datatable row action

The same launch works from a `lightning-datatable` row. Take the ID from the row, and send the name if you have it so the host can skip its lookup:

```js
handleRowAction(event) {
  const { action, row } = event.detail;
  if (action.name !== 'change_owner') return;

  this.ackTimer = setTimeout(() => this.showProblem(), 1000);
  publish(this.messageContext, BRIDGE, {
    eventType: 'changeOwner.launch',
    sourceId: this.sourceId,
    payload: {
      recordId: row.Id,
      sObjectName: 'Case',
      recordName: row.CaseNumber,
      supportQueues: true // Case can be owned by a queue
    }
  });
}
```

## Mobile

In the Salesforce Mobile app `force:showPanel` takes over the screen as the native backdrop canvas, the same one as tapping Change Owner on a record. That is parity with the platform, not a degradation. Don't assume modal chrome, and don't branch on form factor: the error path is for a missing host, not mobile.

## Gotchas

- **No callback.** The panel closes and the LWC learns nothing. Refresh yourself (`notifyRecordUpdateAvailable` or your own reload).
- **Polymorphic owner.** Only add `Group` to `entities` when the owner field accepts queues.
- **Name resolution needs FLS.** If the title says "this record", read access on the name field is usually missing.
- **Shared host state.** If the LWC caches host presence at module level, one probe covers all instances, but a page that loads before the host renders pays one timeout.
- **One launch at a time.** While a launch is still being checked, the host acks a second one but ignores it.
- **Transfer access.** If the user can't reassign, `force:changeOwnerSubmit` fails with a generic Salesforce error. Checking `hasTransferAccess` first just saves the user filling in a picker.

## Limitations

- `onCreate` is undocumented too. If a release drops it, users would see the error toast even when the panel opens.
- If the panel really fails to open, the user waits about 10s for the error.
- The Aura dependency is permanent for as long as you want the native panel.
- No Experience Cloud or Classic: `force:showPanel` is LEX only.
- Not recommended for managed packages. It worked in my packaging org, but the native panel never opened in a subscriber org.

## Deployment

Ship it unmanaged, and keep the host, the LWC and the channel in the same namespace. The `markup://force:` prefix stays bare even when your channel is namespaced, since `force` is the platform namespace.

Place the host on the same page as the LWC, or in the app's utility bar. It implements both `flexipage:availableForAllPageTypes` and `lightning:backgroundUtilityItem`.

Originated in Universal Data Grid, but the technique stands alone.
