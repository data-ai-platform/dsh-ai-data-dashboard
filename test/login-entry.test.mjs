import test from 'node:test';
import assert from 'node:assert/strict';
import { openLoginEntry, setLoginEntryOpener } from '../src/login-entry.ts';

test('去登录入口：调用已注册的导航并支持安全清理', () => {
  let calls = 0;
  assert.equal(openLoginEntry(), false);

  const disposeA = setLoginEntryOpener(() => { calls += 1; });
  assert.equal(openLoginEntry(), true);
  assert.equal(calls, 1);

  const disposeB = setLoginEntryOpener(() => { calls += 10; });
  disposeA();
  assert.equal(openLoginEntry(), true, '旧清理不能移除后来注册的入口');
  assert.equal(calls, 11);

  disposeB();
  assert.equal(openLoginEntry(), false);
  assert.equal(calls, 11);
});
