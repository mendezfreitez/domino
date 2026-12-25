import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_NAME_LENGTH,
  getPlayerNameError,
  sanitizePlayerName,
} from "./playerName.ts";

test("sanitizePlayerName elimina todo lo que no sea letra o número y limita a 12", () => {
  assert.equal(sanitizePlayerName("  Ana_1!  "), "Ana1");
  assert.equal(sanitizePlayerName("José Ñandú 2"), "JoséÑandú2");
  assert.equal(sanitizePlayerName("abcdefghijklmnop"), "abcdefghijkl");
  assert.equal(sanitizePlayerName(""), "");
  assert.equal(sanitizePlayerName("   "), "");
  assert.equal(sanitizePlayerName("😀ab"), "ab");
});

test("getPlayerNameError rechaza nombres vacíos, cortos, largos o con símbolos", () => {
  assert.match(getPlayerNameError("") ?? "", /nombre/i);
  assert.match(getPlayerNameError("   ") ?? "", /nombre/i);
  assert.match(getPlayerNameError("ab") ?? "", /3 caracteres/);
  assert.match(getPlayerNameError("a") ?? "", /3 caracteres/);
  assert.match(getPlayerNameError("abcdefghijklm") ?? "", /12 caracteres/);
  assert.match(getPlayerNameError(" Ana 1") ?? "", /letras y números/);
  assert.match(getPlayerNameError("Ana_1") ?? "", /letras y números/);
  assert.match(getPlayerNameError("Ana-1") ?? "", /letras y números/);
  assert.match(getPlayerNameError("Ana!") ?? "", /letras y números/);
});

test("getPlayerNameError acepta letras acentuadas y números entre 3 y 12 caracteres", () => {
  assert.equal(getPlayerNameError("Ana"), null);
  assert.equal(getPlayerNameError("José1"), null);
  assert.equal(getPlayerNameError("Ñandú23"), null);
  assert.equal(getPlayerNameError("a".repeat(MAX_NAME_LENGTH)), null);
  assert.equal(getPlayerNameError("  Ana1  "), null);
});
