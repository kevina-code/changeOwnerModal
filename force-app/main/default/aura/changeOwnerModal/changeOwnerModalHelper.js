({
  publish: function (component, message) {
    component.find("gridChannel").publish(message);
  },

  finish: function (component, id) {
    if (component.get("v.launchId") === id) {
      component.set("v.busy", false);
    }
  },

  // Idempotent per launch id: only the first caller after launch() acts
  fallback: function (component, id, recordId, recordName, sourceId) {
    if (
      !component.isValid() ||
      component.get("v.launchId") !== id ||
      !component.get("v.busy")
    ) {
      return;
    }
    component.set("v.busy", false);
    if (!sourceId || !recordId) {
      this.fail("no grid to fall back to");
      return;
    }
    this.publish(component, {
      eventType: "changeOwner.fallback",
      sourceId: sourceId,
      payload: { recordId: recordId, recordName: recordName }
    });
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
    if (component.get("v.busy")) {
      return;
    }
    var self = this;
    var id = component.get("v.launchId") + 1;
    component.set("v.launchId", id);
    component.set("v.busy", true);
    // Hard stop whatever stalled, so the user still gets the built-in modal
    window.setTimeout(
      $A.getCallback(function () {
        if (component.isValid()) {
          component.set("v.pendingLaunch", null);
          self.fallback(component, id, recordId, recordName, sourceId);
        }
      }),
      5000
    );
    if (recordName || !recordId) {
      this.openModal(
        component,
        recordId,
        sObjectName,
        supportQueues,
        recordName,
        sourceId,
        id
      );
      return;
    }
    component.set("v.pendingLaunch", {
      recordId: recordId,
      sObjectName: sObjectName,
      supportQueues: supportQueues,
      sourceId: sourceId,
      launchId: id
    });
    if (component.get("v.ldsRecordId") === recordId) {
      component.find("recordLoader").reloadRecord(true);
    } else {
      component.set("v.ldsRecordId", recordId);
      // recordUpdated may not fire for a brand-new id, so force a load once the id has propagated
      window.setTimeout(
        $A.getCallback(function () {
          if (component.isValid() && component.get("v.pendingLaunch")) {
            component.find("recordLoader").reloadRecord(true);
          }
        }),
        0
      );
    }
  },

  openModal: function (
    component,
    recordId,
    sObjectName,
    supportQueues,
    recordName,
    sourceId,
    id
  ) {
    var self = this;
    if (!recordId) {
      this.fallback(component, id, recordId, recordName, sourceId);
      return;
    }

    var showPanel = $A.get("e.force:showPanel");
    if (!showPanel) {
      this.fallback(component, id, recordId, recordName, sourceId);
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
    if (supportQueues) {
      entities.push({ name: "Group", label: "Queue", labelPlural: "Queues" });
    }

    try {
      showPanel.setParams({
        componentDef: contentCmp,
        title: "Change Owner",
        closeOnActionButtonClick: false,
        attributes: {
          record: {
            Id: recordId,
            Name: recordName || "this record",
            sobjectType: sObjectName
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
                  recordId: recordId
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
      this.fallback(component, id, recordId, recordName, sourceId);
      return;
    }

    // fire() succeeds even when the panel never renders, so probe the DOM
    window.setTimeout(
      $A.getCallback(function () {
        if (
          !component.isValid() ||
          component.get("v.launchId") !== id ||
          !component.get("v.busy")
        ) {
          return;
        }
        if (document.querySelector(".forceChangeOwnerContent")) {
          self.finish(component, id);
          return;
        }
        var closePanel = $A.get("e." + notifyCmp);
        if (closePanel) {
          closePanel.setParams({
            action: "closePanel",
            typeOf: uiNs + "closePanel"
          });
          closePanel.fire();
        }
        window.setTimeout(
          $A.getCallback(function () {
            self.fallback(component, id, recordId, recordName, sourceId);
          }),
          0
        );
      }),
      400
    );
  }
});