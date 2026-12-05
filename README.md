# changeOwnerModal

An Aura host that opens Salesforce's **native Change Owner panel** on behalf of an LWC, on desktop and mobile, with a fallback to the LWC's own modal when the host isn't on the page.

LWC has no API for the Change Owner panel. It's accessible, mobile-correct, queue-aware and enforces transfer rules, so it's worth reaching. The panel is opened with `force:showPanel`, whose change-owner content is `INTERNAL` access and can't be referenced from a component namespace. This host builds the descriptor at runtime, which the compiler never sees and the runtime resolves fine.

> **Unsupported by contract.** This uses internal Salesforce events that can change without notice. Test on every release. Validated against Winter '27 (API 68) only.

## What doesn't work

- `sforce.one.changeOwner()`: Salesforce1-era, not available in LEX desktop or most mobile contexts.
- Navigating to the quick action URL (`/lightning/action/quick/...`): full page navigation, not a panel.
- `lightning-record-form` / `lightning:recordEditForm`: edits a field, with no User/Queue picker, queue rules or transfer handling.
- Building your own modal: the honest option, and what the fallback does, but you inherit the polymorphic picker, queue support and mobile layout.
- Referencing the literal descriptor fails to compile:

```
Access to EVENT markup://force:changeOwnerContent with access INTERNAL
is not allowed from namespace c
```

## Architecture

```
LWC (publisher)                    Aura host (subscriber)
   |                                      |
   |-- changeOwner.hostReady <------------|  on render
   |                                      |
   |-- changeOwner.launch {recordId} ---> |
   |<------------- changeOwner.ack -------|
   |                                      |-- force:showPanel
   |                                      |   (native panel / mobile canvas)
   |<----------- changeOwner.fallback ----|  if it didn't render
   |-- own modal                          |
```

Three messages exist because the LWC has to know whether a host is present before it commits: `fire()` returns happily even when nothing renders. `hostReady` announces presence, `ack` confirms the launch landed, and a timeout turns silence into a fallback.

The cost: **an Aura component sits on your page permanently.**

The channel is `APPLICATION` scope, so every instance on the page sees every message. `sourceId` filters traffic so two grids on one page don't fight.

### Message channel fields

| Field       | Purpose                                                        |
| ----------- | -------------------------------------------------------------- |
| `eventType` | `changeOwner.hostReady` / `launch` / `ack` / `fallback`        |
| `sourceId`  | Caller identity, so hosts ignore other components' traffic     |
| `payload`   | `recordId`, `sObjectName`, `recordName`, `supportQueues`       |

You supply your own Lightning Message Channel; the component references it as `YOUR_MESSAGE_CHANNEL_NAME__c` in [changeOwnerModal.cmp](force-app/main/default/aura/changeOwnerModal/changeOwnerModal.cmp). Change that type to your channel.

## How the host works

- **Descriptors by concatenation.** `force:changeOwnerContent`, `force:changeOwnerSubmit` and `ui:notify` are assembled from string pieces. Don't inline them.
- **Record name.** `force:recordData` (`COMPACT` layout) resolves a human-readable name for the panel title when the LWC only has an Id.
- **`launchId` guard.** Each launch is idempotent, so a late timeout from launch 1 can't cancel launch 2.
- **Queues.** `entities` is `User` only; `Group` (Queue) is added when the caller reports `supportQueues` (polymorphic `OwnerId`, e.g. Case, Lead).
- **Render probe.** `fire()` succeeds even if the panel never renders, so after 400ms the host looks for `.forceChangeOwnerContent`; if absent it closes the panel and publishes `changeOwner.fallback`. A 5s hard stop covers stalls.

## LWC side (sketch)

The caller decides whether the field is polymorphic, starts an ack timer, subscribes, then publishes `changeOwner.launch`. If no ack arrives, it marks the host absent for the rest of the session and uses its own modal.

```js
publish(this._messageContext, YOUR_EVENT, {
  eventType: 'changeOwner.launch',
  sourceId: this.sourceId,
  payload: { recordId, sObjectName, recordName, supportQueues }
});
```

Handle `hostReady` (mark present), `ack` (clear timer) and `fallback` (open your own modal) filtered by `sourceId`.

## Mobile

In the Salesforce Mobile app `force:showPanel` takes over the screen as the native backdrop canvas, the same one as tapping Change Owner on a record. That is parity with the platform, not a degradation. Don't assume modal chrome, and don't branch on form factor: the fallback covers a missing host, not mobile.

## Gotchas

- **No callback.** The panel closes and the LWC learns nothing. Refresh yourself (`getRecordNotifyChange` or your own reload).
- **Polymorphic owner.** Only add `Group` to `entities` when the owner field accepts queues.
- **Name resolution needs FLS.** If the title says "this record", read access on the name field is usually missing.
- **Shared host state.** If the LWC caches host presence at module level, one probe covers all instances, but a page that loads before the host renders pays one timeout.
- **Transfer access.** If the user can't reassign, `force:changeOwnerSubmit` fails with a generic Salesforce error. Checking `hasTransferAccess` first just saves the user filling in a picker.

## Limitations

- The DOM probe relies on a private class; it can break silently on any release, and the fallback will quietly take over.
- 400ms is a guess; on slow cellular the probe can close a panel about to open and show the fallback instead.
- The Aura dependency is permanent for as long as you want the native panel.
- No Experience Cloud or Classic: `force:showPanel` is LEX only.
- Mixed namespaces (managed channel with unmanaged host, or vice versa) are untested.

## Deployment

Both bundles ship fine unmanaged. `access="global"` on the host only matters when it's in a managed package and installing orgs must place it. Keep every bundle in the same namespace. The `markup://force:` prefix stays bare even when your channel is namespaced, since `force` is the platform namespace.

Place the host on the same page as the LWC (record or app pages). It's `flexipage:availableForAllPageTypes`, so an admin adds it like any component. It renders nothing; it's a background utility.

```
sf project deploy start -d force-app -o <org>
```

Originated in Universal Data Grid, but the technique stands alone.

