({
  handleRender: function (component, event, helper) {
    if (component.get("v.hostAnnounced")) {
      return;
    }
    component.set("v.hostAnnounced", true);
    helper.publish(component, { eventType: "changeOwner.hostReady" });
  },

  handleMessage: function (component, message, helper) {
    if (!message || message.getParam("eventType") !== "changeOwner.launch") {
      return;
    }
    var data = message.getParam("payload") || {};
    var sourceId = message.getParam("sourceId");
    helper.publish(component, {
      eventType: "changeOwner.ack",
      sourceId: sourceId,
      payload: { recordId: data.recordId }
    });
    helper.launch(
      component,
      data.recordId,
      data.sObjectName,
      data.supportQueues === true,
      data.recordName,
      sourceId
    );
  },

  handleRecordLoaded: function (component, event, helper) {
    if (!component.get("v.pendingLaunch")) {
      return;
    }
    var changeType = event.getParams().changeType;
    var name = "this record";
    if (changeType === "LOADED" || changeType === "CHANGED") {
      var f = component.get("v.ldsFields") || {};
      name = f.Name || f.CaseNumber || f.Subject || "this record";
    } else if (changeType !== "ERROR") {
      return;
    }
    helper.nameLoaded(component, name);
  }
});