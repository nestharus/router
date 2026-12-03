import {
  Cell,
  Column,
  ColumnDef,
  ExpandedState,
  Row,
  RowSelectionState,
  SortingState,
  Table as TanstackTable,
} from "@tanstack/react-table";
import { Virtualizer } from "@tanstack/react-virtual";

import React from "react";

import { TableProps } from "../Table/Table";

export interface DataTableProps<TData> extends Pick<
  TableProps,
  "afterContent" | "containerClassName"
> {
  /**
   * Cell selection handlers and state
   */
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
  className?: string;
  /**
   * Column order state for drag-and-drop column reordering.
   * Array of column IDs in the desired order.
   */
  columnOrder?: string[];
  // We use any here because it's entirely the ColumnDef's responsibility to define the type of the
  // data and handle it correctly.
  // oxlint-disable-next-line typescript/no-explicit-any
  columns: ColumnDef<TData, any>[];
  data: TData[];
  /**
   * Whether to enable row selection (default: false)
   */
  enableSelection?: boolean;
  /**
   * State for expanded rows
   */
  expanded?: ExpandedState;
  /**
   * Configuration for built-in row expansion
   */
  expansion?: {
    /**
     * Base indentation in pixels (default: 12)
     */
    baseIndentation?: number;
    /**
     * Indentation per depth level in pixels (default: 12)
     */
    depthIndentation?: number;
    /**
     * Whether to show expansion UI (chevron buttons)
     */
    enabled: boolean;
    /**
     * Whether to highlight parent/child rows with background colors (default: false)
     */
    highlightRows?: boolean;
    /**
     * Minimum number of subRows to show expand button (default: 2)
     */
    minSubRowsForExpansion?: number;
  };
  /**
   * Whether the table should stretch to fill its container width.
   * When true (default), columns will grow proportionally to fill available space.
   * When false, columns use their defined sizes and table scrolls horizontally if needed.
   * @default true
   */
  fillWidth?: boolean;
  /**
   * Optional function to compute a background color for each row based on its data.
   * Returns a CSS color string to apply as an inline style to cells.
   * Useful for conditional row highlighting (e.g., highlighting qualifying R&D PRs).
   *
   * @param row - The row data
   * @param isDarkMode - Whether the app is in dark mode
   * @returns A CSS color string or undefined
   *
   * @example
   * getRowBackgroundColor={row =>
   *   row.isQualifying ? "var(--wv-bg-status-success-subtle)" : undefined
   * }
   */
  getRowBackgroundColor?: (row: TData, isDarkMode: boolean) => string | undefined;
  getRowCanExpand?: (row: Row<TData>) => boolean;
  /**
   * Optional function to compute a CSS class name for each row based on its data.
   * Useful for conditional row styling beyond background colors.
   *
   * @example
   * getRowClassName={(row) => row.isSpecial ? "font-bold" : undefined}
   */
  getRowClassName?: (row: TData) => string | undefined;
  /**
   * Function to derive a unique ID for each row.
   * When not provided, the row index is used, which can cause stale UI
   * when rows are removed or reordered.
   */
  getRowId?: (originalRow: TData, index: number) => string;
  /**
   * Function to get sub rows for expanding functionality
   */
  getSubRows?: (originalRow: TData) => TData[] | undefined;
  /**
   * Column IDs to hide from the table
   */
  hiddenColumns?: string[];
  /**
   * Callback for when expanded state changes
   */
  onExpandedChange?: (
    updaterOrValue: ((old: ExpandedState) => ExpandedState) | ExpandedState,
  ) => void;
  /**
   * Makes rows clickable with the mouse. Rows are not focusable, so give each row a real control
   * (e.g. a button in its first cell) whose click bubbles up here for keyboard users.
   */
  onRowClick?: (row: TData) => void;
  /**
   * Callback for when row selection state changes
   */
  onRowSelectionChange?: (
    updaterOrValue: ((old: RowSelectionState) => RowSelectionState) | RowSelectionState,
  ) => void;
  /**
   * Callback for when sorting state changes
   */
  onSortingChange?: (updaterOrValue: ((old: SortingState) => SortingState) | SortingState) => void;
  /**
   * Callback to receive the virtualizer instance for external scroll control.
   * May be called more than once if the virtualizer instance changes (e.g. due to data updates).
   */
  onVirtualizerReady?: (virtualizer: Virtualizer<HTMLDivElement, Element>) => void;
  /**
   * IDs of columns that should be pinned to the left.
   */
  pinnedColumns?: string[];
  /**
   * Optional action overlaid on the trailing edge of the first visible cell. It is revealed on row
   * hover or focus and consumes no layout width, so the cell's content keeps the full column. The
   * reveal needs rows marked with `group` through {@link DataTableProps.getRowClassName}.
   */
  renderRowAction?: (row: TData) => React.ReactNode;
  /**
   * State for row selection
   */
  rowSelection?: RowSelectionState;
  /**
   * Row indices that should always be rendered even when outside the visible range.
   * Useful for keeping selected cells in the DOM for copy operations.
   */
  selectedRowIndices?: Set<number>;
  /**
   * State for sorted columns
   */
  sorting?: SortingState;
  /**
   * External table instance. If provided, DataTable will use this instead of creating its own.
   * Useful when you need to share table state with external hooks (e.g., cell selection).
   */
  table?: TanstackTable<TData>;
  /**
   * Configuration for row virtualization.
   */
  virtualization?: {
    /** Number of rows to render above and below the visible range (default: 4) */
    overscan?: number;
    /** Height of each row in pixels (default: 49) */
    rowHeight?: number;
  };
}
