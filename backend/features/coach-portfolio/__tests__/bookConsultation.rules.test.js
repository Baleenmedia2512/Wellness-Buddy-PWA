/**
 * Run: node --test backend/features/coach-portfolio/__tests__/bookConsultation.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBookConsultationEmail,
  normalizeBookPhone,
  parseBookConsultationInput,
  resolveCoachEnquiryEmail,
  DEFAULT_BOOK_NOTE,
} from '../domain/bookConsultation.rules.js';

describe('coach-portfolio bookConsultation.rules', () => {
  it('normalizes phone to digits and rejects short numbers', () => {
    assert.equal(normalizeBookPhone('98765 43210'), '9876543210');
    assert.equal(normalizeBookPhone('+91-98765-43210'), '919876543210');
    assert.equal(normalizeBookPhone('123'), null);
    assert.equal(normalizeBookPhone(''), null);
  });

  it('parses a valid booking payload and defaults the note', () => {
    const parsed = parseBookConsultationInput({
      publicSlug: 'Madurai/Avaniyapuram/Priya',
      name: '  Ravi Kumar  ',
      phone: '9876543210',
      note: '  ',
    });
    assert.equal(parsed.ok, true);
    assert.equal(parsed.publicSlug, 'madurai/avaniyapuram/priya');
    assert.equal(parsed.name, 'Ravi Kumar');
    assert.equal(parsed.phone, '9876543210');
    assert.equal(parsed.note, DEFAULT_BOOK_NOTE);
  });

  it('rejects missing name or phone', () => {
    assert.equal(parseBookConsultationInput({
      publicSlug: 'a/b/c',
      name: '',
      phone: '9876543210',
    }).ok, false);
    assert.equal(parseBookConsultationInput({
      publicSlug: 'a/b/c',
      name: 'Ravi',
      phone: '12',
    }).ok, false);
  });

  it('resolves coach email with business first then account fallback', () => {
    assert.equal(
      resolveCoachEnquiryEmail({
        businessEmail: 'centre@example.com',
        accountEmail: 'account@example.com',
      }),
      'centre@example.com',
    );
    assert.equal(
      resolveCoachEnquiryEmail({
        businessEmail: '',
        accountEmail: 'Account@Example.com',
      }),
      'account@example.com',
    );
    assert.equal(
      resolveCoachEnquiryEmail({ businessEmail: 'nope', accountEmail: '' }),
      null,
    );
  });

  it('builds plain + html email with visitor details', () => {
    const mail = buildBookConsultationEmail({
      coachName: 'Priya',
      visitorName: 'Ravi <Test>',
      visitorPhone: '9876543210',
      note: 'Need weight loss help',
      publicSlug: 'madurai/avaniyapuram/priya',
    });
    assert.match(mail.subject, /Ravi/);
    assert.match(mail.text, /Need weight loss help/);
    assert.match(mail.text, /9876543210/);
    assert.match(mail.html, /Ravi &lt;Test&gt;/);
    assert.match(mail.html, /Need weight loss help/);
  });
});
