import { test } from 'node:test';
import assert from 'node:assert/strict';

import { phoneNumber, whatsappLink } from '../src/lib/notices.ts';

test('telefone ganha o país uma vez só, e o que não é telefone não vira link', () => {
  assert.equal(phoneNumber('(62) 90000-0000'), '5562900000000');
  assert.equal(phoneNumber('062 3000-0000'), '556230000000');
  assert.equal(phoneNumber('+55 62 90000-0000'), '5562900000000');
  // DDD 55 sem o país continua sendo DDD.
  assert.equal(phoneNumber('55 90000-0000'), '5555900000000');
  assert.equal(phoneNumber('900000000'), null);
  assert.equal(phoneNumber(null), null);
});

test('o texto vai pronto no endereço', () => {
  assert.equal(whatsappLink('5562900000000', 'Vi "água" & cerca'),
    'https://wa.me/5562900000000?text=Vi%20%22%C3%A1gua%22%20%26%20cerca');
});
