"use client";

import type { DataTableProps } from "./DataTableProps";

import { Cell, Column, flexRender, Row } from "@tanstack/react-table";

import React, { type JSX, useMemo } from "react";

import { cn } from "../../../tools/cn";
import { deepEqual } from "../../../tools/deepEqual";
import { Table } from "../Table/Table";
import { DefaultExpandButton } from "./DataTableExpandButton";
import { columnSizeCss } from "./helpers/columnSizeVar";

export function fillWidthFlex<TData>(
  column: Column<TData>,
  columns: readonly Column<TData>[],
  sizeVar: string,
) {
  const grows =
    column.columnDef.meta?.grow === true ||
    !columns.some(other => other.columnDef.meta?.grow === true);
  return `${grows ? 1 : 0} 0 ${sizeVar}`;
}

export function getCommonPinningStyles<TData>(
  column: Column<TData>,
  options?: { backgroundColor?: string; hasRowClassName?: boolean },
): React.CSSProperties {
  const isPinned = column.getIsPinned();

  // Only set backgroundColor if:
  // 1. An explicit backgroundColor is provided, OR
  // 2. The column is pinned (needs background to prevent content showing through), AND no custom row class
  const shouldSetBackground =
    options?.backgroundColor != null || (isPinned !== false && options?.hasRowClassName !== true);

  return {
    backgroundColor: shouldSetBackground
      ? (options?.backgroundColor ?? "var(--wv-bg-surface)")
      : undefined,
    left: isPinned === "left" ? `${column.getStart("left")}px` : undefined,
    position: isPinned !== false ? "sticky" : "relative",
    right: isPinned === "right" ? `${column.getAfter("right")}px` : undefined,
    zIndex: isPinned !== false ? 1 : 0,
  };
}

/**
 * Sticky left/right styles for pinned header cells. Vertical stickiness (keeping the
 * header row itself pinned to the top of the scroll container) lives on `<thead>`
 * instead (see the `sticky top-0` class on `Table.Header` below) — putting `position:
 * sticky; top: 0` on the `<th>` looks equivalent but isn't: the virtualized header row
 * (`<tr>` set to `display: flex`; `<th>` set to `display: inline-flex`) still respects
 * `<thead>` stickiness fine, but a flex-row `<th>` cannot itself stick vertically once
 * its owning `<tr>` is no longer laid out as a row in a table — only `<thead>`'s
 * `table-header-group` box participates in the table's sticky-positioning chain.
 * Inline `position` is required so unstyled non-pinned cells aren't overridden by
 * body-cell pinning helpers that default them to `position: relative`.
 */
export function getHeaderStickyStyles<TData>(column: Column<TData>): React.CSSProperties {
  const isPinned = column.getIsPinned();
  if (isPinned === false) return {};

  return {
    backgroundColor: "var(--wv-bg-surface)",
    left: isPinned === "left" ? `${column.getStart("left")}px` : undefined,
    position: "sticky",
    right: isPinned === "right" ? `${column.getAfter("right")}px` : undefined,
    // Above body cells (z-index 1) so rows don't paint over the header.
    zIndex: 12,
  };
}

interface MemoizedTableRowProps<TData> {
  cellSelection?: {
    getCellSelectionState?: (
      cell: Cell<TData, unknown>,
      rowIndex?: number,
      colIndex?: number,
    ) => {
      isSelected: boolean;
      isSelectionBottom: boolean;
      isSelectionLeft: boolean;
      isSelectionRight: boolean;
      isSelectionTop: boolean;
    };
    handleCellMouseDown: (e: React.MouseEvent<HTMLElement>, cell: Cell<TData, unknown>) => void;
    handleCellMouseOver: (e: React.MouseEvent<HTMLElement>, cell: Cell<TData, unknown>) => void;
    handleCellMouseUp: (e: React.MouseEvent<HTMLElement>, cell: Cell<TData, unknown>) => void;
    isCellSelected: (cell: Cell<TData, unknown>) => boolean;
  };
  /** Column order for drag-and-drop reordering - changes trigger re-render */
  columnOrder?: string[];
  expansion?: {
    baseIndentation?: number;
    depthIndentation?: number;
    enabled: boolean;
    highlightRows?: boolean;
    minSubRowsForExpansion?: number;
  };
  /** Whether cells should use flex to fill available width */
  fillWidth?: boolean;
  hasAnyExpandableRows: boolean;
  // Pass expansion state as props to enable proper memoization
  isExpanded: boolean;
  isSelected: boolean;
  onRowClick?: (row: TData) => void;
  parentIsExpanded: boolean | undefined;
  renderRowAction?: (row: TData) => React.ReactNode;
  row: Row<TData>;
  /**
   * Optional background color to apply to this row's cells (from getRowBackgroundColor prop).
   */
  rowBackgroundColor?: string;
  /**
   * Optional CSS class name to apply to this row (from getRowClassName prop).
   */
  rowClassName?: string;
  rowIndex: number;
  /** Style for virtualized rows with absolute positioning */
  style?: React.CSSProperties;
}

/**
 * Memoized table row component that only re-renders when this specific row is affected by expansion changes.
 * This prevents unnecessary re-renders of all rows when only a subset should update.
 */
function MemoizedTableRowInner<TData>({
  cellSelection,
  expansion,
  fillWidth,
  hasAnyExpandableRows,
  isExpanded,
  isSelected,
  onRowClick,
  parentIsExpanded: _parentIsExpanded,
  renderRowAction,
  row,
  rowBackgroundColor: customRowBackgroundColor,
  rowClassName,
  rowIndex,
  style,
}: MemoizedTableRowProps<TData>) {
  const hasChildren = Boolean(
    expansion?.enabled === true &&
    row.getCanExpand() &&
    row.subRows.length >= (expansion.minSubRowsForExpansion ?? 2),
  );

  const isChildRow = row.depth > 0;
  const isExpandedParent = hasChildren && isExpanded;

  // Determine the background color for this row
  const rowBackgroundColor = useMemo(() => {
    // Apply custom row background color if provided (e.g., for R&D qualifying rows or wasted licenses)
    if (customRowBackgroundColor != null) {
      return customRowBackgroundColor;
    }

    // Only apply highlighting if explicitly enabled
    if (expansion?.highlightRows === true) {
      // Only apply backgrounds to expanded parents and their descendants
      if (isExpandedParent || isChildRow) {
        // Named interaction tints step by depth and adapt to light and dark on their own
        if (row.depth === 0) {
          return "var(--wv-bg-selected)";
        }
        return row.depth === 1 ? "var(--wv-bg-hover)" : "var(--wv-bg-active)";
      }
      // Collapsed rows have no special background
    }
    return undefined;
  }, [customRowBackgroundColor, expansion?.highlightRows, row.depth, isExpandedParent, isChildRow]);

  const cellBackgroundColor = isSelected ? "var(--wv-bg-action-subtle-active)" : rowBackgroundColor;

  return (
    <Table.Row
      key={row.id}
      data-row-id={row.id}
      data-state={isSelected ? "selected" : undefined}
      data-depth={row.depth}
      data-expandable={hasChildren}
      data-expanded={isExpandedParent}
      interactive={onRowClick != null}
      onClick={onRowClick == null ? undefined : () => onRowClick(row.original)}
      className={cn(
        onRowClick != null && "cursor-pointer",
        isChildRow && "data-table-child-row",
        hasChildren && "data-table-expandable-row",
        isExpandedParent && "data-table-expanded-parent",
        // Remove border for highlighted rows to create seamless shaded sections
        expansion?.highlightRows === true && (isExpandedParent || isChildRow) && "border-b-0",
        // Change border color to match selection color for selected rows
        isSelected && "border-b-wv-action",
        // The row action overlay is revealed with group-hover/group-focus-within
        renderRowAction != null && "group",
        // Custom row class from getRowClassName prop
        rowClassName,
      )}
      style={style}
    >
      {row.getVisibleCells().map((cell, cellIndex) => {
        const isExpandColumn = expansion?.enabled === true && cellIndex === 0;
        const isFirstCell = cellIndex === 0;
        const selectionState = cellSelection?.getCellSelectionState?.(cell, rowIndex, cellIndex);
        const isCellSelected =
          selectionState?.isSelected ?? cellSelection?.isCellSelected(cell) ?? false;
        // Use the same CSS variable as headers to ensure alignment
        const cellSizeVar = columnSizeCss(cell.column.id);
        const paintedCellBackground = isCellSelected
          ? "var(--wv-bg-action-subtle)"
          : cellBackgroundColor;
        const renderedRowAction = isFirstCell ? renderRowAction?.(row.original) : null;

        return (
          <Table.Cell
            key={cell.id}
            className={cn(
              "relative inline-flex items-center overflow-hidden",
              isExpandColumn && "data-table-expand-cell",
            )}
            onMouseDown={e => cellSelection?.handleCellMouseDown(e, cell)}
            onMouseUp={e => cellSelection?.handleCellMouseUp(e, cell)}
            onMouseOver={e => cellSelection?.handleCellMouseOver(e, cell)}
            style={{
              ...getCommonPinningStyles(cell.column, {
                backgroundColor: paintedCellBackground,
                hasRowClassName: rowClassName != null,
              }),
              paddingLeft:
                isExpandColumn === true
                  ? `${(expansion.baseIndentation ?? 12) + row.depth * (expansion.depthIndentation ?? 12)}px`
                  : undefined,
              ...(fillWidth === true
                ? {
                    flex: fillWidthFlex(
                      cell.column,
                      cell.getContext().table.getVisibleLeafColumns(),
                      cellSizeVar,
                    ),
                  }
                : { width: cellSizeVar }),
            }}
          >
            {isCellSelected && (
              <div
                className={cn(
                  "pointer-events-none absolute inset-0 border-wv-action",
                  selectionState != null
                    ? cn(
                        selectionState.isSelectionTop && "border-t",
                        selectionState.isSelectionBottom && "border-b",
                        selectionState.isSelectionLeft && "border-l",
                        selectionState.isSelectionRight && "border-r",
                      )
                    : "border",
                )}
              />
            )}
            {isExpandColumn === true ? (
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {hasAnyExpandableRows === true && (
                  <div className="relative flex w-6 shrink-0">
                    {hasChildren === true && (
                      <DefaultExpandButton
                        isExpanded={isExpanded}
                        onToggle={row.getToggleExpandedHandler()}
                      />
                    )}
                  </div>
                )}
                <div className="flex min-w-0 flex-1 items-center truncate">
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </div>
              </div>
            ) : (
              // Gives cell content the column's width in both layouts: width-relative content
              // (w-full bars, text-right, truncate) collapses or overflows without it.
              <div className="min-w-0 flex-1">
                {flexRender(cell.column.columnDef.cell, cell.getContext())}
              </div>
            )}
            {renderedRowAction != null && (
              <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center pl-6 pr-2 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
                <div className="absolute inset-0 bg-gradient-to-l from-wv-surface from-[calc(100%-1.5rem)] to-transparent" />
                {/*
                  Translucent tints (selection, custom row colors) composite over the page
                  background, so the fade needs the same two layers or it shows as a pale block.
                  Opaque interaction tokens already carry their own surface color, so a second
                  underlay would show as a visible band.
                */}
                {paintedCellBackground != null &&
                  paintedCellBackground !== "var(--wv-bg-selected)" &&
                  paintedCellBackground !== "var(--wv-bg-hover)" &&
                  paintedCellBackground !== "var(--wv-bg-active)" && (
                    <div
                      className="absolute inset-0"
                      style={{
                        background: `linear-gradient(to left, ${paintedCellBackground} calc(100% - 1.5rem), transparent)`,
                      }}
                    />
                  )}
                {/*
                  Pointer events stay off until the action is visible, otherwise the invisible
                  control sits over the tail of the cell's content and swallows clicks meant for it.
                */}
                <div className="pointer-events-none relative group-focus-within:pointer-events-auto group-hover:pointer-events-auto [@media(hover:none)]:pointer-events-auto">
                  {renderedRowAction}
                </div>
              </div>
            )}
          </Table.Cell>
        );
      })}
    </Table.Row>
  );
}

function areRowPropsEqual<TData>(
  prevProps: MemoizedTableRowProps<TData>,
  nextProps: MemoizedTableRowProps<TData>,
): boolean {
  const prevRow = prevProps.row;
  const nextRow = nextProps.row;

  // 0. If row index changed
  if (prevProps.rowIndex !== nextProps.rowIndex) {
    return false;
  }

  // 1. If this row's expansion state changed (most important for parent rows)
  if (prevProps.isExpanded !== nextProps.isExpanded) {
    return false; // Re-render needed
  }

  // 2. If this row became visible/hidden (parent expansion changed)
  if (prevProps.parentIsExpanded !== nextProps.parentIsExpanded) {
    return false; // Re-render needed
  }

  // 3. If the row's expandable state changed (children added/removed)
  const prevCanExpand = prevRow.getCanExpand();
  const nextCanExpand = nextRow.getCanExpand();
  if (prevCanExpand !== nextCanExpand) {
    return false; // Re-render needed
  }

  // 4. If the row's selection state changed
  if (prevProps.isSelected !== nextProps.isSelected) {
    return false; // Re-render needed
  }

  // 5. If expansion settings changed
  if (
    prevProps.expansion?.enabled !== nextProps.expansion?.enabled ||
    prevProps.expansion?.highlightRows !== nextProps.expansion?.highlightRows ||
    prevProps.hasAnyExpandableRows !== nextProps.hasAnyExpandableRows
  ) {
    return false; // Re-render needed
  }

  // 6. If cell selection changed (force re-render to update cell highlighting)
  if (prevProps.cellSelection !== nextProps.cellSelection) {
    return false; // Re-render needed
  }

  // 7. If row className changed (from getRowClassName)
  if (prevProps.rowClassName !== nextProps.rowClassName) {
    return false; // Re-render needed
  }

  if (prevProps.renderRowAction !== nextProps.renderRowAction) {
    return false;
  }

  if (prevProps.onRowClick !== nextProps.onRowClick) {
    return false;
  }

  // 8. If row background color changed (from getRowBackgroundColor)
  if (prevProps.rowBackgroundColor !== nextProps.rowBackgroundColor) {
    return false; // Re-render needed
  }

  // 9. If column order changed (for drag-and-drop reordering)
  if (prevProps.columnOrder !== nextProps.columnOrder) {
    return false; // Re-render needed
  }

  // Check if the row object itself changed (new reference)
  if (prevRow !== nextRow) {
    return false; // Re-render needed
  }

  // 7. If the style changed (for virtualized rows)
  if (prevProps.style !== nextProps.style && !deepEqual(prevProps.style, nextProps.style)) {
    return false; // Re-render needed
  }

  // Otherwise, no re-render needed
  return true; // Skip re-render
}

export const MemoizedTableRow = React.memo(MemoizedTableRowInner, areRowPropsEqual) as <TData>(
  props: MemoizedTableRowProps<TData>,
) => JSX.Element;
