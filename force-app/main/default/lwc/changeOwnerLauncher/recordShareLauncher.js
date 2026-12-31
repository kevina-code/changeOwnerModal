import { LightningElement, api, wire } from 'lwc';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import { publish, subscribe, unsubscribe, APPLICATION_SCOPE, MessageContext } from 'lightning/messageService';
import BRIDGE from '@salesforce/messageChannel/Native_Modal_Bridge__c';

// How long to wait for the Aura host to answer before assuming it isn't on the page
const ACK_TIMEOUT_MS = 1000;

export default class RecordShareLauncher extends LightningElement {
  @api recordId;
  @api objectApiName;

  // The return address: the host echoes it back, so only this instance reacts to its replies
  sourceId = `record-share-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  isWaiting = false;
  subscription;
  ackTimer;

  @wire(MessageContext) messageContext;

  connectedCallback() {
    this.subscription = subscribe(this.messageContext, BRIDGE, (message) => this.handleMessage(message), {
      scope: APPLICATION_SCOPE
    });
  }

  disconnectedCallback() {
    this.stopWaiting();
    unsubscribe(this.subscription);
    this.subscription = null;
  }

  get isButtonDisabled() {
    return this.isWaiting || !this.recordId || !this.objectApiName;
  }

  handleClick() {
    this.isWaiting = true;
    // Start the timer first, so an immediate ack has something to clear
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    this.ackTimer = setTimeout(() => {
      this.stopWaiting();
      this.showProblem('The recordShareModal host did not answer. Is it on this page or in the utility bar?');
    }, ACK_TIMEOUT_MS);

    publish(this.messageContext, BRIDGE, {
      eventType: 'recordShare.launch',
      sourceId: this.sourceId,
      payload: {
        recordId: this.recordId,
        sObjectName: this.objectApiName
      }
    });
  }

  handleMessage(message) {
    if (message?.sourceId !== this.sourceId) {
      return;
    }
    if (message.eventType === 'recordShare.ack') {
      this.stopWaiting();
    } else if (message.eventType === 'recordShare.fallback') {
      // The host's way of saying the modal never appeared
      this.stopWaiting();
      this.showProblem('The native Sharing modal did not open.');
    }
  }

  stopWaiting() {
    clearTimeout(this.ackTimer);
    this.ackTimer = null;
    this.isWaiting = false;
  }

  showProblem(reason) {
    this.dispatchEvent(new ShowToastEvent({ title: 'Share', message: reason, variant: 'warning' }));
  }
}
