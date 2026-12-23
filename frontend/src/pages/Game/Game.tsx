import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent } from "react";
import { createPortal } from "react-dom";
import { LogOut } from "lucide-react";
import { Board } from "../../components/Board/Board";
import { toRotatedView } from "../../components/Board/dominoLayout";
import type { Orientation } from "../../components/Board/dominoLayout";
import { Player } from "../../components/Player/Player";
import { PlayerHand } from "../../components/PlayerHand/PlayerHand";
import { DominoTile } from "../../components/DominoTile/DominoTile";
import { teamName, type Player as PlayerType } from "../../types/Player";
import { sortHandTiles } from "../../types/Domino";
import type { GameFinishedPayload, PublicGameState } from "../../types/Game";
import "./Game.css";

const DESIGN_WIDTH = 1920;
const DESIGN_HEIGHT = 1080;
const ZOOM = 1.03;
const MIN_SCALE = 0.25;
/** Duración de la vuelta del fantasma a la mano (algo mayor que la transición CSS). */
const DRAG_RETURN_MS = 240;
/** Píxeles de movimiento antes de considerar el gesto como arrastre (y no click). */
const DRAG_THRESHOLD_PX = 8;
/**
 * Margen extra alrededor de la zona visible para aceptar el soltado.
 * Se mide en anchos de la zona: 1 = una zona más allá de su borde.
 */
const DROP_ZONE_TOLERANCE_WIDTHS = 1.5;

// Distancia de un punto (px de viewport) a un rectángulo: 0 si está dentro,
// si no, distancia al borde o esquina más cercana.
function distanceToRect(
  x: number,
  y: number,
  rect: DOMRect
): number {
  const dx = Math.max(rect.left - x, 0, x - rect.right);
  const dy = Math.max(rect.top - y, 0, y - rect.bottom);
  return Math.hypot(dx, dy);
}

interface DropZone {
  side: "left" | "right";
  element: HTMLElement;
}

/**
 * Zona de colocación bajo el punto, con la misma tolerancia que se usa al
 * soltar: primero respeta el hit-test real y, si no hay zona debajo, acepta la
 * más cercana dentro de un ancho de zona. Así el fantasma se orienta al acercar
 * el gesto al área soltable, no solo al entrar en su rectángulo visible.
 */
function findDropZone(x: number, y: number): DropZone | null {
  const hit = document.elementFromPoint(x, y);
  const direct =
    hit instanceof Element
      ? hit.closest<HTMLElement>("[data-drop-side]")
      : null;
  if (direct) {
    const side = direct.getAttribute("data-drop-side");
    if (side === "left" || side === "right") {
      return { side, element: direct };
    }
  }

  let best: HTMLElement | null = null;
  let bestDist = Infinity;
  for (const candidate of document.querySelectorAll<HTMLElement>(
    "[data-drop-side]"
  )) {
    const rect = candidate.getBoundingClientRect();
    const dist = distanceToRect(x, y, rect);
    if (
      dist <= rect.width * DROP_ZONE_TOLERANCE_WIDTHS &&
      dist < bestDist
    ) {
      bestDist = dist;
      best = candidate;
    }
  }
  if (!best) return null;
  const side = best.getAttribute("data-drop-side");
  if (side !== "left" && side !== "right") return null;
  return { side, element: best };
}

interface DragPreview {
  side: "left" | "right";
  orientation: Orientation;
  displayLeft: number;
  displayRight: number;
}

/**
 * Modo "móvil en vertical": pantalla táctil (puntero grueso) apuntando en
 * portrait. La mesa se rota 90° por CSS para verse en horizontal; portada y
 * sala no se tocan (el hook vive solo en la mesa).
 *
 * Se usa `useLayoutEffect` para que la rotación esté aplicada antes del primer
 * paint y no se vea ni un frame en vertical sin girar.
 */
function useRotatedMode(): boolean {
  const [rotated, setRotated] = useState(false);
  useLayoutEffect(() => {
    const mql = window.matchMedia(
      "(orientation: portrait) and (pointer: coarse)"
    );
    setRotated(mql.matches);
    const onChange = (event: MediaQueryListEvent) =>
      setRotated(event.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return rotated;
}

interface GameProps {
  state: PublicGameState;
  result: GameFinishedPayload | null;
  error: string | null;
  lastPass: { playerId: string; name: string } | null;
  /** Jugadores que perdieron la conexión: la partida queda inhabilitada. */
  disconnectedNames: string[];
  onPlayTile: (tileId: string, side: "left" | "right") => void;
  onPass: () => void;
  onLeave: () => void;
  onStartNextRound: () => void;
}

export function Game({
  state,
  result,
  error,
  lastPass,
  disconnectedNames,
  onPlayTile,
  onPass,
  onLeave,
  onStartNextRound,
}: GameProps) {
  // Ficha cuyo gesto está en curso (click o arrastre, aún sin decidir).
  const [gestureTileId, setGestureTileId] = useState<string | null>(null);
  // Ficha en arrastre real (ya superó el umbral): muestra fantasma.
  const [dragTileId, setDragTileId] = useState<string | null>(null);
  const [dragGhost, setDragGhost] = useState<{ x: number; y: number } | null>(
    null
  );
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const [dragReturning, setDragReturning] = useState<boolean>(false);
  // Ficha elegida por click/tap (no arrastre). Queda resaltada hasta que se
  // coloca en un costado válido o se toca otra vez.
  const [selectedTileId, setSelectedTileId] = useState<string | null>(null);
  const [showResult, setShowResult] = useState<boolean>(true);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState<boolean>(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState<number>(1);
  const scaleRef = useRef<number>(scale);
  scaleRef.current = scale;
  /** Evita que los pointermove sigan moviendo el fantasma mientras vuelve. */
  const dragReturningRef = useRef<boolean>(false);
  const returnTimerRef = useRef<number | null>(null);
  /** Gesto en curso que aún no se decide si es click o arrastre. */
  const pendingDragRef = useRef<{
    tileId: string;
    startX: number;
    startY: number;
  } | null>(null);
  /** Verdadero cuando el gesto ya superó el umbral y es un arrastre real. */
  const isRealDragRef = useRef<boolean>(false);
  const rotated = useRotatedMode();

  useLayoutEffect(() => {
    const recompute = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      // En modo rotado el viewport CSS sigue siendo vertical (390×844), pero la
      // mesa se dibuja rotada: se escala contra las dimensiones EFECTIVAS en
      // horizontal (844×390) para que ocupe la pantalla como corresponde.
      const effW = rotated ? Math.max(w, h) : w;
      const effH = rotated ? Math.min(w, h) : h;
      const next = Math.max(
        Math.min(effW / DESIGN_WIDTH, effH / DESIGN_HEIGHT) * ZOOM,
        MIN_SCALE
      );
      setScale(next);
    };
    recompute();
    window.addEventListener("resize", recompute);
    return () => window.removeEventListener("resize", recompute);
  }, [rotated]);

  useEffect(
    () => () => {
      if (returnTimerRef.current !== null) {
        window.clearTimeout(returnTimerRef.current);
      }
    },
    []
  );

  const youId = state.yourPlayerId;
  const waitingForReconnect = disconnectedNames.length > 0;
  const isYourTurn =
    state.status === "playing" &&
    state.currentPlayer === youId &&
    !waitingForReconnect;
  const mustPass = isYourTurn && state.mustPass;

  const boardLeft = state.board.length ? state.board[0].left : null;
  const boardRight = state.board.length
    ? state.board[state.board.length - 1].right
    : null;

  const playableIds = useMemo(() => {
    const ids = new Set<string>();
    if (state.status !== "playing" || waitingForReconnect) return ids;
    for (const tile of state.yourHand) {
      if (boardLeft === null || boardRight === null) {
        ids.add(tile.id);
      } else if (
        tile.left === boardLeft ||
        tile.right === boardLeft ||
        tile.left === boardRight ||
        tile.right === boardRight
      ) {
        ids.add(tile.id);
      }
    }
    return ids;
  }, [state.yourHand, state.status, boardLeft, boardRight, waitingForReconnect]);

  const cancelReturnAnimation = () => {
    if (returnTimerRef.current !== null) {
      window.clearTimeout(returnTimerRef.current);
      returnTimerRef.current = null;
    }
    dragReturningRef.current = false;
    setDragReturning(false);
  };

  const handleDrop = (tileId: string, side: "left" | "right") => {
    if (waitingForReconnect) return;
    const tile = state.yourHand.find((t) => t.id === tileId);
    cancelReturnAnimation();
    pendingDragRef.current = null;
    isRealDragRef.current = false;
    setGestureTileId(null);
    setDragTileId(null);
    setDragPreview(null);
    setSelectedTileId(null);
    if (!tile) return;
    const valid =
      side === "left"
        ? boardLeft === null ||
        tile.left === boardLeft ||
        tile.right === boardLeft
        : boardRight === null ||
        tile.left === boardRight ||
        tile.right === boardRight;
    if (!valid) return;
    onPlayTile(tileId, side);
  };

  // Si la ficha seleccionada ya no está en mano (cambió la ronda/estado), se limpia.
  useEffect(() => {
    if (selectedTileId && !state.yourHand.some((t) => t.id === selectedTileId)) {
      setSelectedTileId(null);
    }
  }, [state.yourHand, selectedTileId]);

  // Al dejar de ser tu turno o terminar la partida, se limpia la selección.
  useEffect(() => {
    if (!isYourTurn || state.status !== "playing") {
      setSelectedTileId(null);
    }
  }, [isYourTurn, state.status]);

  // Gesto sobre una ficha: pointerdown guarda el inicio; si el puntero se mueve
  // más de DRAG_THRESHOLD_PX se convierte en arrastre (fantasma + drop); si se
  // suelta sin superar el umbral, se interpreta como click/tap y solo selecciona
  // la ficha. Así conviven arrastrar y hacer click para colocar por costado.
  const latestDrag = useRef({
    tileId: null as string | null,
    yourHand: state.yourHand,
    boardLeft,
    boardRight,
    onPlayTile,
  });
  latestDrag.current.tileId = gestureTileId;
  latestDrag.current.yourHand = state.yourHand;
  latestDrag.current.boardLeft = boardLeft;
  latestDrag.current.boardRight = boardRight;
  latestDrag.current.onPlayTile = onPlayTile;

  useEffect(() => {
    if (!gestureTileId) return;
    document.body.classList.add("domino-dragging");

    const onMove = (event: globalThis.PointerEvent) => {
      if (dragReturningRef.current) return;
      const pending = pendingDragRef.current;
      const current = latestDrag.current;

      // Aún no es arrastre: solo se activa si supera el umbral (si no, es click).
      if (!isRealDragRef.current) {
        if (!pending) return;
        const dx = event.clientX - pending.startX;
        const dy = event.clientY - pending.startY;
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        isRealDragRef.current = true;
        setSelectedTileId(null);
        setDragTileId(pending.tileId);
        // cae a la lógica de arrastre real con este mismo evento
      }

      if (!isRealDragRef.current) return;
      event.preventDefault();
      setDragGhost({ x: event.clientX, y: event.clientY });

      const tile = current.tileId
        ? current.yourHand.find((t) => t.id === current.tileId) ?? null
        : null;
      const zone = findDropZone(event.clientX, event.clientY);
      let next: DragPreview | null = null;
      if (zone && tile) {
        const connectionValue =
          zone.side === "left" ? current.boardLeft : current.boardRight;
        const valid =
          connectionValue === null ||
          tile.left === connectionValue ||
          tile.right === connectionValue;
        const orientation = zone.element.getAttribute("data-drop-orientation");
        const displayLeft = zone.element.getAttribute("data-drop-display-left");
        const displayRight = zone.element.getAttribute(
          "data-drop-display-right"
        );
        if (
          valid &&
          (orientation === "horizontal" || orientation === "vertical") &&
          displayLeft !== null &&
          displayRight !== null
        ) {
          next = {
            side: zone.side,
            orientation,
            displayLeft: Number(displayLeft),
            displayRight: Number(displayRight),
          };
        }
      }
      setDragPreview((prev) => {
        if (prev === null && next === null) return prev;
        if (
          prev !== null &&
          next !== null &&
          prev.side === next.side &&
          prev.orientation === next.orientation &&
          prev.displayLeft === next.displayLeft &&
          prev.displayRight === next.displayRight
        ) {
          return prev;
        }
        return next;
      });
    };

    const finishDrag = () => {
      dragReturningRef.current = false;
      isRealDragRef.current = false;
      pendingDragRef.current = null;
      setGestureTileId(null);
      setDragTileId(null);
      setDragGhost(null);
      setDragPreview(null);
      setDragReturning(false);
    };

    /**
     * Colocación rechazada: en vez de un modal, el fantasma vuelve deslizándose
     * hasta la ficha oculta de la mano. Cuando llega, se revela la ficha real.
     */
    const returnToHand = () => {
      const handTile = document.querySelector<HTMLElement>(
        ".player-hand .tile-dragging"
      );
      if (!handTile) {
        finishDrag();
        return;
      }
      const rect = handTile.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        finishDrag();
        return;
      }

      // El fantasma usa translate(-50%, -85%) respecto de su centro: su centro
      // visual queda 0.35 veces su altura por encima del `top` de la caja.
      const s = Math.max(scaleRef.current, 0.01);
      const targetX = rect.left + rect.width / 2;
      const targetY = rect.top + rect.height / 2 + 0.35 * (rect.height / s);

      dragReturningRef.current = true;
      setDragPreview(null);
      setDragReturning(true);
      setDragGhost({ x: targetX, y: targetY });

      if (returnTimerRef.current !== null) {
        window.clearTimeout(returnTimerRef.current);
      }
      returnTimerRef.current = window.setTimeout(() => {
        returnTimerRef.current = null;
        finishDrag();
      }, DRAG_RETURN_MS);
    };

    const onUp = (event: globalThis.PointerEvent) => {
      if (dragReturningRef.current) return;
      const current = latestDrag.current;
      const tileId = current.tileId;

      // Gesto corto (sin superar umbral): es un click/tap -> seleccionar ficha.
      if (!isRealDragRef.current) {
        if (tileId) {
          setSelectedTileId((prev) => (prev === tileId ? null : tileId));
        }
        pendingDragRef.current = null;
        setGestureTileId(null);
        return;
      }

      const zone = findDropZone(event.clientX, event.clientY);

      if (zone && tileId) {
        const side = zone.side;
        const tile = current.yourHand.find((t) => t.id === tileId);
        if (tile) {
          const valid =
            side === "left"
              ? current.boardLeft === null ||
              tile.left === current.boardLeft ||
              tile.right === current.boardLeft
              : current.boardRight === null ||
              tile.left === current.boardRight ||
              tile.right === current.boardRight;
          if (valid) {
            current.onPlayTile(tileId, side);
            finishDrag();
            setSelectedTileId(null);
            return;
          }
        }
      }

      returnToHand();
    };

    const onLeave = () => {
      if (dragReturningRef.current) return;
      if (!isRealDragRef.current) {
        // Gesto cancelado antes de ser arrastre: no seleccionar.
        pendingDragRef.current = null;
        setGestureTileId(null);
        return;
      }
      finishDrag();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    document.addEventListener("mouseleave", onLeave);
    return () => {
      document.body.classList.remove("domino-dragging");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.removeEventListener("mouseleave", onLeave);
    };
  }, [gestureTileId]);

  const handleTilePointerDown = (
    tileId: string,
    event: PointerEvent<HTMLElement>
  ) => {
    if (event.button !== 0) return;
    if (state.status !== "playing" || !isYourTurn) return;
    event.preventDefault();
    cancelReturnAnimation();
    // No iniciamos arrastre todavía: guardamos el inicio y decidimos en
    // pointermove/pointerup si es un click (selección) o un arrastre real.
    pendingDragRef.current = { tileId, startX: event.clientX, startY: event.clientY };
    isRealDragRef.current = false;
    setGestureTileId(tileId);
    setDragTileId(null);
    setDragPreview(null);
    setDragGhost(null);
  };

  // Ficha activa: la que se arrastra, o la seleccionada por click.
  const dragTile = state.yourHand.find((t) => t.id === dragTileId) ?? null;
  const selectedTile = state.yourHand.find((t) => t.id === selectedTileId) ?? null;
  const activeTile = dragTile ?? selectedTile;
  const activeTileId = dragTileId ?? selectedTileId;
  const dropLeftValid =
    activeTile !== null &&
    (boardLeft === null ||
      activeTile.left === boardLeft ||
      activeTile.right === boardLeft);
  const dropRightValid =
    activeTile !== null &&
    (boardRight === null ||
      activeTile.left === boardRight ||
      activeTile.right === boardRight);

  // El fantasma usa la orientación prevista por el tablero cuando el puntero
  // está dentro del área soltable de una zona válida. En móvil rotado se adapta
  // a la mesa para que la cara que conecta siga apuntando al extremo correcto.
  const ghostView = useMemo(() => {
    if (!dragTile) return null;
    if (!dragPreview) {
      if (dragReturning) {
        // Al volver a la mano, el fantasma debe tener la misma orientación en
        // pantalla que la ficha real, que vive dentro de la mesa (y de su
        // posible rotación de 90°).
        const view = toRotatedView(
          "vertical",
          dragTile.left,
          dragTile.right,
          rotated
        );
        return {
          tile: {
            id: dragTile.id,
            left: view.displayLeft,
            right: view.displayRight,
          },
          orientation: view.orientation,
        };
      }
      return { tile: dragTile, orientation: "vertical" as const };
    }
    const view = toRotatedView(
      dragPreview.orientation,
      dragPreview.displayLeft,
      dragPreview.displayRight,
      rotated
    );
    return {
      tile: {
        id: dragTile.id,
        left: view.displayLeft,
        right: view.displayRight,
      },
      orientation: view.orientation,
    };
  }, [dragTile, dragPreview, dragReturning, rotated]);

  const currentPlayer = state.players.find((p) => p.id === state.currentPlayer);
  const winner = state.players.find((p) => p.id === (result?.winnerId ?? state.winnerId));
  const winnerTeam = result?.winnerTeam ?? state.winnerTeam;
  const abandonedPlayer = state.abandonedPlayer ?? null;

  // Asientos relativos a cada jugador: tú estás abajo (tu propia mano),
  // tu compañero arriba y los dos rivales a los costados. La mesa es una
  // rotación fija y coherente (posición 0 abajo, 1 izquierda, 2 arriba,
  // 3 derecha), de modo que el sentido de los turnos es siempre antihorario
  // desde cualquier asiento: quien te sigue (posición −1) se sienta a tu
  // derecha, luego el compañero arriba y el anterior a tu izquierda.
  const you = state.players.find((p) => p.id === youId);
  const mod4 = (n: number) => ((n % 4) + 4) % 4;
  const seatAt = (offset: number) =>
    you === undefined
      ? undefined
      : state.players.find((p) => p.position === mod4(you.position + offset));

  const seatCards = [
    { className: "game-seat-top", player: seatAt(2) },
    { className: "game-seat-left", player: seatAt(1) },
    { className: "game-seat-right", player: seatAt(3) },
  ].filter(
    (seat): seat is { className: string; player: PlayerType } =>
      seat.player !== undefined
  );

  // Modal de conteo de fichas: muestra una fila por equipo (0 y luego 1)
  // siempre —quien se quedó sin fichas aparece sin ellas— con las manos
  // ordenadas de menor a mayor (sortHandTiles) y, por equipo, la sumatoria de
  // puntos de las fichas restantes (cada ficha vale `left + right`).
  const revealTeams = useMemo(() => {
    const groups = new Map<number, PlayerType[]>();
    const pips = new Map<number, number>();
    for (const player of state.players) {
      const hand = state.revealedHands?.[player.id] ?? [];
      const playerPips = hand.reduce((sum, t) => sum + t.left + t.right, 0);
      pips.set(player.team, (pips.get(player.team) ?? 0) + playerPips);
      const list = groups.get(player.team);
      if (list) list.push(player);
      else groups.set(player.team, [player]);
    }
    const order = [...new Set(state.players.map((p) => p.team))].sort(
      (a, b) => a - b
    );
    return order.map((team) => ({
      team,
      totalPips: pips.get(team) ?? 0,
      members: (groups.get(team) ?? []).filter(
        (player) => (state.revealedHands?.[player.id] ?? []).length > 0
      ),
    }));
  }, [state.players, state.revealedHands]);

  const finishedReason = result?.winnerReason ?? state.winnerReason;
  const isRoundOver = state.status === "round-over";
  const isFinished = state.status === "finished";
  const isPlayerLeft = finishedReason === "player-left";
  const blocker = state.players.find(
    (p) => p.id === (result?.blockedById ?? state.blockedById)
  );

  // El abandono no usa el modal de conteo: solo interesa quién se fue y qué
  // equipo gana. El equipo ganador se guarda en el estado; si falta (registro
  // antiguo), se deduce del jugador que abandonó o del roster restante.
  const playerLeftWinningTeam = (() => {
    if (abandonedPlayer !== null) return 1 - abandonedPlayer.team;
    if (winnerTeam !== null) return winnerTeam;
    const counts = new Map<number, number>();
    for (const player of state.players) {
      counts.set(player.team, (counts.get(player.team) ?? 0) + 1);
    }
    let best: number | null = null;
    let bestCount = -1;
    for (const [team, count] of counts) {
      if (count > bestCount) {
        best = team;
        bestCount = count;
      }
    }
    return best;
  })();
  const playerLeftWinners =
    playerLeftWinningTeam === null
      ? []
      : state.players
          .filter((player) => player.team === playerLeftWinningTeam)
          .sort((a, b) => a.position - b.position);
  const playerLeftWinnersLabel = playerLeftWinners
    .map((player) => player.name)
    .join(" y ");

  // Fin del match por puntos. Se lee del estado y no solo del evento
  // `game_finished` para que el modal también aparezca al recargar la página
  // después de que el equipo ganador alcanzara el objetivo.
  const matchWinnerTeam = result?.matchWinnerTeam ?? state.matchWinnerTeam ?? null;
  const isMatchOver = isFinished && matchWinnerTeam !== null;
  const matchWinnersLabel =
    matchWinnerTeam === null
      ? ""
      : teamName(state.players, matchWinnerTeam) || teamName(matchWinnerTeam);
  const matchWinners = useMemo(
    () =>
      matchWinnerTeam === null
        ? []
        : state.players
            .filter((p) => p.team === matchWinnerTeam)
            .sort((a, b) => a.position - b.position),
    [state.players, matchWinnerTeam]
  );
  const matchWinnerScore =
    matchWinnerTeam === null ? 0 : (state.teamScores?.[matchWinnerTeam] ?? 0);
  const matchTargetScore = state.targetScore ?? 100;

  // Cada jugador confirma por separado que quiere la siguiente ronda. El estado
  // llega por broadcast, así que el contador de los que faltan se mantiene vivo
  // en todas las pantallas sin estado local: cuando ya pulsó el último, el
  // servidor cambia el status a "playing" y el modal desaparece solo.
  const readyForNextRound = state.readyForNextRound ?? [];
  const youAreReady = readyForNextRound.includes(youId);
  const playersMissing = Math.max(
    0,
    state.players.length - readyForNextRound.length
  );
  const showWaitingForPlayers =
    isRoundOver && youAreReady && playersMissing > 0;

  // Al terminar ronda/partida se muestra primero el modal de resultado; el de
  // fichas restantes aparece tras pulsar "Mostrar fichas". Si ya se mostró el
  // resultado de esta ronda (match o ronda), al iniciar la siguiente se reinicia.
  useEffect(() => {
    if (isRoundOver || isFinished) {
      setShowResult(true);
    }
  }, [state.status, state.roundNumber]);

  // Si alguien se desconecta a mitad de un gesto, se cancela cualquier ficha
  // seleccionada o en arrastre para que la mesa quede completamente inactiva.
  useEffect(() => {
    if (waitingForReconnect) {
      cancelReturnAnimation();
      pendingDragRef.current = null;
      isRealDragRef.current = false;
      setGestureTileId(null);
      setDragTileId(null);
      setDragGhost(null);
      setDragPreview(null);
      setSelectedTileId(null);
    }
  }, [waitingForReconnect]);


const estadoPartida = (state: any) => {
  return(
    isFinished
                ? state.matchWinnerTeam !== null
                  ? `Partida terminada — gana ${teamName(state.matchWinnerTeam)}`
                  : "Partida terminada"
                : waitingForReconnect
                  ? `Esperando a que ${disconnectedNames.join(", ")} vuelva${disconnectedNames.length > 1 ? "n" : ""}…`
                  : isRoundOver
                    ? `Ronda ${state.roundNumber} terminada`
                    : isYourTurn
                      ? "Es tu turno"
                      : `Turno de ${currentPlayer?.name ?? "…"}`
  )
}



  return (
    <div className={`game-viewport${rotated ? " game-rotated" : ""}`}>
      <div
        className="game-stage"
        ref={stageRef}
        style={{ "--game-scale": scale } as CSSProperties}
      >
        <div className="game">
          <header className="game-header">
            <div className="game-header-left">
              <div className="game-scoreboard" aria-label="Marcador de puntos">
                <span className="game-scoreboard-label">
                  Marcador · Ronda {state.roundNumber || 1}
                </span>
                <div className="game-score team-0">
                  <span className="game-score-dot team-0" aria-hidden="true" />
                  <span className="game-score-name">{teamName(state.players, 0)}</span>
                  <span className="game-score-points">
                    {(state.teamScores?.[0] ?? 0)} pts
                  </span>
                </div>
                <div className="game-score team-1">
                  <span className="game-score-dot team-1" aria-hidden="true" />
                  <span className="game-score-name">{teamName(state.players, 1)}</span>
                  <span className="game-score-points">
                    {(state.teamScores?.[1] ?? 0)} pts
                  </span>
                </div>
              </div>
            </div>
            <div className="game-header-right">
              <div className="game-room">
                <span className="game-room-label">Sala</span>
                <span className="game-room-code">{state.roomId}</span>
              </div>
              <button
                className="game-leave"
                onClick={() => setShowLeaveConfirm(true)}
                aria-label="Abandonar partida"
              >
                <LogOut size={17} aria-hidden="true" />
                <span>Abandonar</span>
              </button>
            </div>
          </header>

          <section className="game-table">
            {seatCards.map(({ className, player }) => (
              <div
                key={player.id}
                className={`game-seat ${className} team-${player.team}`}
              >
                <Player
                  player={player}
                  isYou={player.id === youId}
                  isCurrent={player.id === state.currentPlayer}
                  tileCount={state.handCounts[player.id] ?? 0}
                />
              </div>
            ))}
            <main className="game-board-center">
              <Board
                tiles={state.board}
                anchorId={state.boardAnchorId}
                activeTileId={waitingForReconnect ? null : activeTileId}
                clickTileId={waitingForReconnect ? null : selectedTileId}
                dragTile={waitingForReconnect ? null : activeTile}
                dropLeftValid={waitingForReconnect ? false : dropLeftValid}
                dropRightValid={waitingForReconnect ? false : dropRightValid}
                onDropTile={handleDrop}
                estadoPartida={estadoPartida(state)}
                starterName={currentPlayer?.name ?? "el jugador inicial"}
              />
            </main>
          </section>

          {isPlayerLeft && (
            <div className="reveal-overlay" role="dialog" aria-modal="true">
              <div className="reveal-modal player-left-modal">
                <h2 className="reveal-title">Partida terminada</h2>
                <p className="reveal-subtitle player-left-message">
                  <strong>{abandonedPlayer?.name ?? "Un jugador"}</strong>{" "}
                  abandonó la partida.
                </p>
                {playerLeftWinners.length > 0 ? (
                  <p className="reveal-subtitle player-left-message">
                    Por tanto,{" "}
                    <strong>{playerLeftWinnersLabel}</strong>{" "}
                    {playerLeftWinners.length === 1 ? "gana" : "ganan"} la
                    partida.
                  </p>
                ) : (
                  <p className="reveal-subtitle player-left-message">
                    Por tanto, gana el equipo contrario.
                  </p>
                )}
                <button
                  className="primary player-left-leave"
                  onClick={onLeave}
                >
                  SALIR
                </button>
              </div>
            </div>
          )}

          {(isRoundOver || isFinished) && showResult && !isPlayerLeft && (
            <div className="reveal-overlay" role="dialog" aria-modal="true">
              <div className="reveal-modal">
                <h2 className="reveal-title">
                  {isMatchOver
                    ? "¡Partida finalizada!"
                    : isFinished
                      ? "¡Partida terminada!"
                      : `Ronda ${state.roundNumber} terminada`}
                </h2>

                {isMatchOver ? (
                  <>
                    <div className="match-end-summary">
                      <p className={`match-end-team team-${matchWinnerTeam}`}>
                        Ganan {matchWinnersLabel}
                      </p>
                      <p className="match-end-score">
                        {matchWinnerScore} pts
                        <span className="match-end-target">
                          {" "}· objetivo {matchTargetScore}
                        </span>
                      </p>
                    </div>

                    <div className="match-end-winners">
                      <span className="match-end-label">
                        Jugadores del equipo ganador
                      </span>
                      <ul className="match-end-players">
                        {matchWinners.map((player) => (
                          <li key={player.id} className="match-end-player">
                            <span
                              className={`match-end-dot team-${matchWinnerTeam}`}
                              aria-hidden="true"
                            />
                            <span className="match-end-player-name">
                              {player.name}
                            </span>
                            {player.id === youId && (
                              <span className="match-end-you">tú</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </>
                ) : (
                  <p className="reveal-subtitle">
                    {finishedReason === "blocked" ? (
                      <>
                        <strong style={{paddingTop:"4px"}}>{blocker?.name.toUpperCase() ?? "…"}</strong> trancó la{" "}
                        {isFinished ? "partida" : "ronda"}
                      </>
                    ) : (
                      <div style={{ fontSize: '2rem' }}>
                        Ganan{" "}
                        <strong>{teamName(state.players, winnerTeam ?? -1)}</strong>... <br />
                        <strong style={{marginTop:'4px'}}>{winner?.name.toUpperCase() ?? "…"}</strong> se quedó sin fichas.
                      </div>
                    )}
                  </p>
                )}

                {isMatchOver ? (
                  <div className="match-end-actions">
                    <button
                      className="primary"
                      onClick={() => setShowResult(false)}
                    >
                      VER CONTEO DE FICHAS
                    </button>
                    <button className="match-end-leave" onClick={onLeave}>
                      SALIR
                    </button>
                  </div>
                ) : (
                  <button className="primary" onClick={() => setShowResult(false)} style={{ marginTop: "12px", marginBottom: "4px" }}>
                    VER CONTEO DE FICHAS
                  </button>
                )}
              </div>
            </div>
          )}

          {(isRoundOver || isFinished) && !showResult && !isPlayerLeft && (
            <div className="reveal-overlay" role="dialog" aria-modal="true">
              <div className="reveal-modal">
                <h2 className="reveal-title">Conteo de fichas</h2>
                <p className="reveal-subtitle">
                  {winnerTeam !== null && (
                    <>
                      Ganan{" "}
                      <strong>{teamName(state.players, winnerTeam)}</strong>
                      {finishedReason === "blocked"
                        ? ""
                        : finishedReason === "empty-hand"
                          ? " — se quedó sin fichas"
                          : ""}.{" "}
                    </>
                  )}
                </p>

                <ul className="reveal-list">
                  {revealTeams.map(({ team, totalPips, members }) => (
                    <li key={team} className={`reveal-team team-${team}`}>
                  
                      <div className="reveal-team-players">
                        {members.map((player) => (
                          <div key={player.id} className="reveal-member">
                            <span className="reveal-player">{player.name}</span>
                            <span className="reveal-tiles">
                              {sortHandTiles(
                                state.revealedHands?.[player.id] ?? []
                              ).map((tile) => (
                                <span className="reveal-tile" key={tile.id}>
                                  <DominoTile
                                    tile={tile}
                                    size="hand"
                                    orientation="vertical"
                                  />
                                </span>
                              ))}
                            </span>
                          </div>
                        ))}
                      </div>
                      <span className="reveal-team-total">
                        Total: {totalPips}{" "}
                        {totalPips === 1 ? "punto" : "puntos"}
                      </span>
                    </li>
                  ))}
                </ul>

                {isRoundOver ? (
                  <button
                    className="primary"
                    onClick={onStartNextRound}
                    disabled={waitingForReconnect}
                  >
                    Siguiente ronda
                  </button>
                ) : (
                  <button className="primary" onClick={onLeave}>
                    Cerrar
                  </button>
                )}
              </div>
            </div>
          )}

          {showWaitingForPlayers && (
            <div className="wait-overlay" role="dialog" aria-modal="true">
              <div className="pass-modal">
                <p>
                  Esperando a {playersMissing}{" "}
                  {playersMissing === 1 ? "jugador" : "jugadores"}
                </p>
                <span className="wait-modal-note">
                  Los demás jugadores deben pulsar “Siguiente ronda”.
                </span>
              </div>
            </div>
          )}

          {error && <div className="error-banner game-error">{error}</div>}

          <section className="game-hand-area">
            <PlayerHand
              tiles={state.yourHand}
              draggingTileId={dragTileId}
              selectedTileId={selectedTileId}
              isYourTurn={isYourTurn}
              playableIds={playableIds}
              onTilePointerDown={handleTilePointerDown}
            />
          </section>

          {mustPass && (
            <div className="pass-modal-overlay" role="dialog" aria-modal="true">
              <div className="pass-modal">
                <p>No tienes fichas que puedas colocar en el tablero.</p>
                <button className="primary" onClick={onPass}>
                  PASO
                </button>
              </div>
            </div>
          )}

          {lastPass && (
            <div className="pass-modal-overlay">
              <div className="pass-modal">
                <p>
                  Jugador <strong>{lastPass.name}</strong> ha pasado
                </p>
              </div>
            </div>
          )}

          {showLeaveConfirm && (
            <div
              className="pass-modal-overlay leave-confirm-overlay"
              role="dialog"
              aria-modal="true"
            >
              <div className="pass-modal leave-confirm-modal">
                <p className="leave-confirm-title">
                  ¿Seguro que quieres abandonar la partida?
                </p>
                <span className="leave-confirm-note">
                  Si confirmas, el equipo contrario sera el ganador.
                </span>
                <div className="leave-confirm-actions">
                  <button onClick={() => setShowLeaveConfirm(false)}>
                    Cancelar
                  </button>
                  <button
                    className="game-leave leave-confirm-danger"
                    onClick={() => {
                      setShowLeaveConfirm(false);
                      onLeave();
                    }}
                  >
                    Abandonar
                  </button>
                </div>
              </div>
            </div>
          )}

        </div>
      </div>

      {ghostView &&
        dragGhost &&
        createPortal(
          <div
            className={`drag-ghost${dragReturning ? " drag-ghost-returning" : ""}`}
            style={
              {
                left: dragGhost.x,
                top: dragGhost.y,
                transform: `translate(-50%, -85%) scale(${scale})`,
              } as CSSProperties
            }
            aria-hidden="true"
          >
            <DominoTile
              tile={ghostView.tile}
              size="hand"
              orientation={ghostView.orientation}
            />
          </div>,
          // El fantasma vive en `body` (portal), no dentro de la mesa: cuando
          // la mesa está rotada por transform, un `position: fixed` hijo de un
          // ancestro transformado pasa a depender del wrapper rotado y las
          // coordenadas del puntero (de pantalla) se descuadran. Desde `body`
          // (sin transformar) las coordenadas son directas.
          document.body
        )}
    </div>
  );
}