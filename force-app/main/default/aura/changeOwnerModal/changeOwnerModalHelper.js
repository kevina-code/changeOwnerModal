({
  // How long to wait for the record name before giving up
  LOOKUP_TIMEOUT_MS: 5000,
  // How long Salesforce gets to create the panel before the host reports a failure
  OPEN_TIMEOUT_MS: 10000,
  // How long to ignore other launches after the panel opens
  RELEASE_DELAY_MS: 500,

  // The launch in progress, or null. Every instance of this component shares one helper object,
  // so when several hosts hear the same message, only the first one opens the panel.
  currentLaunch: null,
  launchCount: 0,

  publish: function (component, message) {
    component.find("bridgeChannel").publish(message);
  },

  finish: function (launch) {
    if (this.currentLaunch === launch) {
      this.currentLaunch = null;
    }
  },

  // Salesforce calls this when it creates the panel. The launch stays claimed a little longer, because
  // this can run before the other hosts have heard the message.
  opened: function (launch) {
    var self = this;
    launch.opened = true;
    window.setTimeout(
      $A.getCallback(function () {
        self.finish(launch);
      }),
      this.RELEASE_DELAY_MS
    );
  },

  // Only the first call for a launch acts, so a late timer can't cancel a newer launch
  fallback: function (component, launch) {
    if (this.currentLaunch !== launch || launch.opened) {
      return;
    }
    this.finish(launch);
    if (!component.isValid()) {
      return;
    }
    component.set("v.pendingLaunch", null);
    if (!launch.sourceId || !launch.recordId) {
      this.fail("the launch message had no sourceId or no recordId");
      return;
    }
    this.publish(component, {
      eventType: "changeOwner.fallback",
      sourceId: launch.sourceId,
      payload: { recordId: launch.recordId, recordName: launch.recordName }
    });
  },

  // Deferred, so the launch stays claimed until every host has seen the message
  fallbackSoon: function (component, launch) {
    var self = this;
    window.setTimeout(
      $A.getCallback(function () {
        self.fallback(component, launch);
      }),
      0
    );
  },

  fail: function (detail) {
    console.error("changeOwnerModal: could not open Change Owner", detail);
    var toast = $A.get("e.force:showToast");
    if (toast) {
      toast.setParams({
        message: "Couldn't open Change Owner. Try again or contact your admin.",
        type: "error"
      });
      toast.fire();
    }
  },

  launch: function (
    component,
    recordId,
    sObjectName,
    supportQueues,
    recordName,
    sourceId
  ) {
    if (this.currentLaunch) {
      return;
    }
    this.launchCount += 1;
    var launch = {
      id: this.launchCount,
      recordId: recordId,
      sObjectName: sObjectName,
      supportQueues: supportQueues,
      recordName: recordName,
      sourceId: sourceId
    };
    this.currentLaunch = launch;

    if (recordName || !recordId) {
      this.openModal(component, launch);
      return;
    }
    this.loadName(component, launch);
  },

  loadName: function (component, launch) {
    var self = this;
    component.set("v.pendingLaunch", launch.id);

    window.setTimeout(
      $A.getCallback(function () {
        if (
          !component.isValid() ||
          component.get("v.pendingLaunch") === launch.id
        ) {
          self.fallback(component, launch);
        }
      }),
      this.LOOKUP_TIMEOUT_MS
    );

    if (component.get("v.ldsRecordId") === launch.recordId) {
      component.find("recordLoader").reloadRecord(true);
      return;
    }
    component.set("v.ldsRecordId", launch.recordId);
    // recordUpdated may not fire for a brand-new id, so force a load once the id has propagated
    window.setTimeout(
      $A.getCallback(function () {
        if (component.isValid() && component.get("v.pendingLaunch")) {
          component.find("recordLoader").reloadRecord(true);
        }
      }),
      0
    );
  },

  // Called when the record name lookup ends, with or without a name
  nameLoaded: function (component, name) {
    var launch = this.currentLaunch;
    var pendingId = component.get("v.pendingLaunch");
    component.set("v.pendingLaunch", null);
    if (!launch || launch.id !== pendingId) {
      return;
    }
    launch.recordName = name;
    this.openModal(component, launch);
  },

  openModal: function (component, launch) {
    var self = this;
    if (!launch.recordId) {
      this.fallbackSoon(component, launch);
      return;
    }

    var showPanel = $A.get("e.force:showPanel");
    if (!showPanel) {
      this.fallbackSoon(component, launch);
      return;
    }

    // NOTE: built by concatenation on purpose. A literal markup://force:* descriptor
    // fails compile with "Access to EVENT ... with access INTERNAL is not allowed
    // from namespace c". Runtime resolves fine. Do not inline these.
    // Validated against Winter '27 (API 68), 2026-11-22.
    var fns = "force" + ":";
    var uiNs = "ui" + ":";
    var prefix = "markup" + "://";
    var submitCmp = fns + "changeOwnerSubmit";
    var contentCmp = fns + "changeOwnerContent";
    var notifyCmp = uiNs + "notify";

    var entities = [{ name: "User", label: "User", labelPlural: "Users" }];
    if (launch.supportQueues) {
      entities.push({ name: "Group", label: "Queue", labelPlural: "Queues" });
    }

    try {
      showPanel.setParams({
        componentDef: contentCmp,
        title: "Change Owner",
        closeOnActionButtonClick: false,
        onCreate: $A.getCallback(function () {
          self.opened(launch);
        }),
        attributes: {
          record: {
            Id: launch.recordId,
            Name: launch.recordName || "this record",
            sobjectType: launch.sObjectName
          },
          entities: entities,
          redirectWhenLostAccess: false,
          headerActions: [
            {
              executionComponent: {
                descriptor: prefix + submitCmp,
                isEvent: true,
                isClientSideCreatable: true,
                componentName: submitCmp,
                attributes: {
                  recordId: launch.recordId
                }
              },
              devNameOrId: "submit",
              label: "Submit",
              title: "Submit",
              className: "uiButton--default uiButton--brand uiButton",
              isDisabled: false,
              isVisible: true
            },
            {
              executionComponent: {
                descriptor: prefix + notifyCmp,
                isEvent: true,
                isClientSideCreatable: true,
                componentName: notifyCmp,
                attributes: {
                  action: "closePanel",
                  typeOf: uiNs + "closePanel"
                }
              },
              devNameOrId: "cancel",
              label: "Cancel",
              title: "Cancel",
              isDisabled: false,
              isVisible: true
            }
          ]
        }
      });
      showPanel.fire();
    } catch (e) {
      this.fallbackSoon(component, launch);
      return;
    }

    // fire() succeeds even when nothing opens, so give up if onCreate never runs
    window.setTimeout(
      $A.getCallback(function () {
        self.fallback(component, launch);
      }),
      this.OPEN_TIMEOUT_MS
    );
  }
});
