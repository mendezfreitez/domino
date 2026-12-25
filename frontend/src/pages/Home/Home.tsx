import { FormEvent, useEffect, useState } from "react";
import { emitCreateRoom, emitJoinRoom } from "../../services/socket";
import {
  MAX_NAME_LENGTH,
  getPlayerNameError,
  sanitizePlayerName,
} from "../../services/playerName";
import "./Home.css";

interface HomeProps {
  initialName: string;
  onNameChange: (name: string) => void;
  onClearError: () => void;
  error: string | null;
}

export function Home({ initialName, onNameChange, onClearError, error }: HomeProps) {
  const [name, setName] = useState(() => sanitizePlayerName(initialName));
  const [nameError, setNameError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    if (error) setJoining(false);
  }, [error]);

  const submitName = (): boolean => {
    const validationError = getPlayerNameError(name);
    if (validationError) {
      setNameError(validationError);
      onClearError();
      setJoining(false);
      return false;
    }
    setNameError(null);
    onNameChange(name);
    onClearError();
    return true;
  };

  const handleNameInput = (value: string) => {
    setName(sanitizePlayerName(value));
    setNameError(null);
    onClearError();
  };

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!submitName()) return;
    setJoining(false);
    emitCreateRoom(name);
  };

  const handleJoin = (e: FormEvent) => {
    e.preventDefault();
    if (!submitName()) return;
    setJoining(true);
    emitJoinRoom(code, name);
  };

  return (
    <div className="home">
      <header className="home-header">
        <p className="home-eyebrow">Juego de mesa en línea</p>
        <h1 className="home-title">Dominó</h1>
        <p className="home-subtitle">4 jugadores · 2 vs 2 · en tiempo real</p>
      </header>

      <section className="home-card">
        <div className="home-field">
          <label className="home-label" htmlFor="player-name">
            Tu nombre
          </label>
          <input
            id="player-name"
            type="text"
            value={name}
            maxLength={MAX_NAME_LENGTH}
            onChange={(e) => handleNameInput(e.target.value)}
            placeholder="Ej. Daniel"
            autoComplete="off"
          />
          <p className="home-hint">De 3 a 12 caracteres · solo letras y números</p>
        </div>

        <form onSubmit={handleCreate}>
          <button type="submit" className="primary home-create">
            Crear partida
          </button>
        </form>

        <div className="home-divider"><span>o únete con un código</span></div>

        <form onSubmit={handleJoin} className="home-join-form">
          <input
            type="text"
            className="home-code-input"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="CÓDIGO"
            maxLength={5}
            autoComplete="off"
            aria-label="Código de sala"
          />
          <button type="submit" className="home-join-btn" disabled={code.length !== 5}>
            {joining ? "Uniéndose…" : "Unirse"}
          </button>
        </form>

        {(nameError ?? error) && (
          <div className="error-banner home-error" role="alert">
            {nameError ?? error}
          </div>
        )}
      </section>
      <p className="home-footnote">Comparte el código de sala con tus amigos para jugar.</p>
    </div>
  );
}