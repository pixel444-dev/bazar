import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paginaSegura } from '../src/folha.js';

test('folha que vem de outro computador não roda script nem pula para outro endereço', () => {
  const html = paginaSegura('<!DOCTYPE html><html><head><meta http-equiv="refresh" content="0;url=file:///C:/"></head><body>Ficha</body></html>');
  assert.match(html, /^<!doctype html>/);
  assert.equal(html.match(/http-equiv/g).length, 1, 'só sobra a regra da central');
  assert.match(html, /default-src 'none'/);
  assert.match(html, /Ficha/);
});
