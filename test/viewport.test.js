import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyboardInset, isTextField } from '../js/viewport.js';

const iphone = { layoutHeight: 852, viewHeight: 852, editing: true };

test('клавиатура закрыта — отступа нет', () => {
  assert.equal(keyboardInset(iphone), 0);
  assert.equal(keyboardInset({ ...iphone, viewHeight: 790 }), 0); // панель браузера
});

test('клавиатура открыта — отступ равен закрытой части', () => {
  assert.equal(keyboardInset({ ...iphone, viewHeight: 516 }), 336);
  assert.equal(keyboardInset({ ...iphone, viewHeight: 516, offsetTop: 100 }), 236); // iOS сдвинула экран сама
});

test('поле потеряло фокус или экран увеличен пальцами — отступа нет', () => {
  assert.equal(keyboardInset({ ...iphone, viewHeight: 516, editing: false }), 0);
  assert.equal(keyboardInset({ ...iphone, viewHeight: 426, scale: 2 }), 0);
});

test('клавиатуру вызывают только текстовые поля', () => {
  assert.equal(isTextField({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTextField({ tagName: 'INPUT', type: 'text' }), true);
  assert.equal(isTextField({ tagName: 'INPUT', type: 'time' }), false);
  assert.equal(isTextField({ tagName: 'INPUT', type: 'text', disabled: true }), false);
  assert.equal(isTextField(null), false);
});
