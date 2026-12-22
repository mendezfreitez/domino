import type { PointerEvent } from "react";
import type { DominoTile as Tile } from "../../types/Domino";
import { DominoTile } from "../DominoTile/DominoTile";
import "./PlayerHand.css";

interface PlayerHandProps {
  tiles: Tile[];
  draggingTileId: string | null;
  selectedTileId: string | null;
  isYourTurn: boolean;
  playableIds: Set<string>;
  onTilePointerDown: (tileId: string, event: PointerEvent<HTMLElement>) => void;
}

export function PlayerHand({
  tiles,
  draggingTileId,
  selectedTileId,
  isYourTurn,
  // playableIds,
  onTilePointerDown,
}: PlayerHandProps) {
  return (
    <div className={`player-hand ${isYourTurn ? "tuTurno" : ""}`}>
      {tiles.map((tile) => {
        // const playable = isYourTurn && playableIds.has(tile.id);
        const playable = isYourTurn;
        const isDragging = tile.id === draggingTileId;
        const isSelected = !isDragging && tile.id === selectedTileId;
        const classes = [
          isDragging ? "tile-dragging" : "",
          isSelected ? "tile-selected" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <DominoTile
            key={tile.id}
            tile={tile}
            size="hand"
            orientation="vertical"
            playable={playable || isSelected}
            disabled={!playable && isYourTurn}
            className={classes || undefined}
            onPointerDown={
              playable ? (event) => onTilePointerDown(tile.id, event) : undefined
            }
          />
        );
      })}
    </div>
  );
}