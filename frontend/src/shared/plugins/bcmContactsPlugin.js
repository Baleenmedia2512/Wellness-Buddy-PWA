/**
 * bcmContactsPlugin.js — Capacitor bridge to native BcmContactsPlugin (Android).
 * iOS / web have no native implementation; callers must fall back.
 */
import { registerPlugin } from '@capacitor/core';

const BcmContacts = registerPlugin('BcmContacts');

export default BcmContacts;

/**
 * @param {{ phone: string }} opts
 * @returns {Promise<{ exists?: boolean, contactId?: string }>}
 */
export async function findBcmContactByPhone(opts) {
  if (typeof BcmContacts.findByPhone !== 'function') {
    return { exists: false, contactId: '' };
  }
  return BcmContacts.findByPhone(opts);
}
