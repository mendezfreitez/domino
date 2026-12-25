/**
 * Reglas del nombre del jugador: solo letras y números, entre 3 y 12 caracteres.
 * El backend las comprueba por su cuenta antes de crear o unir a una sala, para
 * que ningún cliente (ni una petición directa) pueda saltárselas.
 */

export const MIN_NAME_LENGTH = 3;
export const MAX_NAME_LENGTH = 12;

const ALLOWED_NAME = /^[\p{L}\p{N}]+$/u;
const INVALID_NAME_CHARS = /[^\p{L}\p{N}]/gu;

export function sanitizePlayerName(value: string): string {
  return (value ?? "").replace(INVALID_NAME_CHARS, "").slice(0, MAX_NAME_LENGTH);
}

export function getPlayerNameError(value: unknown): string | null {
  if (typeof value !== "string") return "Escribe un nombre para jugar.";
  const name = value.trim();
  if (name.length === 0) return "Escribe un nombre para jugar.";
  if (!ALLOWED_NAME.test(name)) {
    return "El nombre solo puede contener letras y números.";
  }
  if (name.length < MIN_NAME_LENGTH) {
    return "El nombre debe tener al menos 3 caracteres.";
  }
  if (name.length > MAX_NAME_LENGTH) {
    return "El nombre debe tener como máximo 12 caracteres.";
  }
  return null;
}
