// The whole sound bank: samples, loops and impulse responses, rendered in code.
import { TRAIN_SR, trainBankSteps } from './bank-train.js';
import { NATURE_SR, natureBankSteps } from './bank-nature.js';
import { valleyImpulse, tunnelImpulse } from './impulses.js';

/** The usual output rate. Impulse responses are rendered again only if the device runs at another. */
export const IMPULSE_RATE = 48000;

function* bankSteps(bank) {
  yield* trainBankSteps(bank);
  yield* natureBankSteps(bank);
  yield;
  bank.impulses = { rate: IMPULSE_RATE, valley: valleyImpulse(IMPULSE_RATE), tunnel: tunnelImpulse(IMPULSE_RATE) };
}

const emptyBank = () => ({ trainRate: TRAIN_SR, natureRate: NATURE_SR });

/** All in one go: for the worker. */
export function renderBank() {
  const bank = emptyBank();
  const steps = bankSteps(bank);
  while (!steps.next().done);
  return bank;
}

/** On the main thread, handing it back whenever a slice has run for a while. */
export async function buildBank() {
  const bank = emptyBank();
  const channel = new MessageChannel();
  const breathe = () => new Promise((resolve) => {
    channel.port1.onmessage = resolve;
    channel.port2.postMessage(0);
  });
  let sliceStart = performance.now();
  const steps = bankSteps(bank);
  while (!steps.next().done) {
    if (performance.now() - sliceStart < 8) continue;
    await breathe();
    sliceStart = performance.now();
  }
  channel.port1.close();
  return bank;
}
