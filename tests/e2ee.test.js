import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptMessageText,
  encryptMessageText,
  generateE2eeKey,
  isEncryptedText,
  isValidE2eeKey,
} from '../src/e2ee.js';

test('AES-256-GCM E2EE encrypts and decrypts Slovak text symmetrically', async () => {
  const key = generateE2eeKey();
  assert.equal(isValidE2eeKey(key), true);

  const original = 'Ahoj Peter, potrebujem sa v pokoji dohodnúť na piatku o 17:00.';
  const ciphertext = await encryptMessageText(original, key);
  assert.equal(isEncryptedText(ciphertext), true);
  assert.ok(!ciphertext.includes('Peter'));

  const decrypted = await decryptMessageText(ciphertext, key);
  assert.equal(decrypted.ok, true);
  assert.equal(decrypted.text, original);
});

test('E2EE decryption rejects wrong keys and passes through plaintext', async () => {
  const key1 = generateE2eeKey();
  const key2 = generateE2eeKey();
  const cipher = await encryptMessageText('Dôverný obsah', key1);

  const wrong = await decryptMessageText(cipher, key2);
  assert.equal(wrong.ok, false);
  assert.ok(wrong.text.includes('Šifrovaná správa'));

  const plain = await decryptMessageText('Obyčajná správa bez šifrovania', key1);
  assert.equal(plain.ok, true);
  assert.equal(plain.encrypted, false);
  assert.equal(plain.text, 'Obyčajná správa bez šifrovania');
  assert.equal(isValidE2eeKey('invalid-key'), false);
});
