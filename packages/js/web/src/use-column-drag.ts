import { type DragMoveEvent, PointerSensor, pointerWithin, useSensor, useSensors } from "@dnd-kit/core";
import { useState } from "react";
import type { ColumnDropTarget } from "./table-header.js";

/** The side of the hovered header the dragged column would land on. */
function dropTargetOf({ active, over, activatorEvent, delta }: DragMoveEvent): ColumnDropTarget | null {
  if (!over || over.id === active.id) return null;
  const pointerX = (activatorEvent as PointerEvent).clientX + delta.x;
  return {
    id: String(over.id),
    position: pointerX < over.rect.left + over.rect.width / 2 ? "before" : "after",
  };
}

/** `DndContext` wiring for dragging one column header onto another. */
export function useColumnDrag(onDrop: (sourceId: string, target: ColumnDropTarget) => void) {
  const [dropTarget, setDropTarget] = useState<ColumnDropTarget | null>(null);
  // A few pixels of slack keeps a click on the handle from starting a drag.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  return {
    dropTarget,
    dndProps: {
      sensors,
      collisionDetection: pointerWithin,
      autoScroll: false,
      // Outside the table, so the screen-reader nodes do not become grid children.
      accessibility: { container: document.body },
      // Both: a move can report the previous header until the over event fires.
      onDragMove: (event: DragMoveEvent) => setDropTarget(dropTargetOf(event)),
      onDragOver: (event: DragMoveEvent) => setDropTarget(dropTargetOf(event)),
      onDragCancel: () => setDropTarget(null),
      onDragEnd: (event: DragMoveEvent) => {
        const target = dropTargetOf(event);
        if (target) onDrop(String(event.active.id), target);
        setDropTarget(null);
      },
    },
  };
}
