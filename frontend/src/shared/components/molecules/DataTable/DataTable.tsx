"use client";

import type { DataTableProps } from "./DataTableProps";

import {
  Cell,
  flexRender,
  getCoreRowModel,
  getExpandedRowModel,
  getSortedRowModel,
  Row,
  useReactTable,
} from "@tanstack/react-table";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";

import { useTheme } from "next-themes";

import { useEffect, useRef, useState } from "react";

import { cn } from "../../../tools/cn";
import { Table } from "../Table/Table";
import { DataTableEmpty } from "./DataTableEmpty";
import { DataTableHeaderCell } from "./DataTableHeaderCell";
import { DataTableLoading } from "./DataTableLoading";
import {
  fillWidthFlex,
  getCommonPinningStyles,
  getHeaderStickyStyles,
  MemoizedTableRow,
} from "./DataTableRow";
import { columnSizeCss } from "./helpers/columnSizeVar";
import { useTableCSSVariables } from "./hooks/useTableCSSVariables";
export type { DataTableProps } from "./DataTableProps";

const DEFAULT_ROW_HEIGHT = 49; // 48px + 1px border
const DEFAULT_OVERSCAN = 4; // 4 rows above and below the visible range
/**
 * Renders a table with data.
 */
export function DataTable<TData>({
  afterContent,
  cellSelection,
  className,
  columnOrder,
  columns,
  containerClassName,
  data,
  enableSelection,
  expanded,
  expansion,
  fillWidth = true,
  getRowBackgroundColor,
  getRowCanExpand,
  getRowClassName,
  getRowId,
  getSubRows,
  hiddenColumns,
  onExpandedChange,
  onRowClick,
  onRowSelectionChange,
  onSortingChange,
  onVirtualizerReady,
  pinnedColumns,
  renderRowAction,
  rowSelection,
  selectedRowIndices,
  sorting,
  table: externalTable,
  virtualization,
}: DataTableProps<TData>) {
  // oxlint-disable-next-line react/incompatible-library -- existing warning baseline
  const internalTable = useReactTable({
    columnResizeMode: "onChange",
    columns,
    data,
    enableRowSelection: enableSelection ?? false,
    getCoreRowModel: getCoreRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
    getRowCanExpand,
    getRowId,
    getSortedRowModel: getSortedRowModel(),
    getSubRows,
    initialState: {
      columnPinning: { left: pinnedColumns },
      columnVisibility: hiddenColumns?.reduce(
        (acc, columnId) => {
          acc[columnId] = false;
          return acc;
        },
        {} as Record<string, boolean>,
      ),
    },
    onExpandedChange,
    ...(onRowSelectionChange != null ? { onRowSelectionChange } : {}),
    ...(onSortingChange != null ? { onSortingChange } : {}),
    state: {
      ...(columnOrder != null ? { columnOrder } : {}),
      expanded,
      ...(rowSelection != null ? { rowSelection } : {}),
      ...(sorting != null ? { sorting } : {}),
    },
  });

  // Use external table if provided, otherwise use internal
  const table = externalTable ?? internalTable;

  const rows = table.getRowModel().rows;
  const cssVars = useTableCSSVariables(table, expansion);

  // Get theme for row background color callback
  const { resolvedTheme } = useTheme();
  const isDarkMode = resolvedTheme === "dark";

  // Check if table has any expandable rows to determine if we need expand button space
  const hasAnyExpandableRows =
    expansion?.enabled === true &&
    rows.some(
      row => row.getCanExpand() && row.subRows.length >= (expansion.minSubRowsForExpansion ?? 2),
    );

  // Virtualization setup
  const parentRef = useRef<HTMLDivElement>(null);

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    estimateSize: () => virtualization?.rowHeight ?? DEFAULT_ROW_HEIGHT,
    getScrollElement: () => parentRef.current,
    overscan: virtualization?.overscan ?? DEFAULT_OVERSCAN,
    rangeExtractor: range => {
      const defaultRange = defaultRangeExtractor(range);

      // Always include rows that have selected cells
      if (selectedRowIndices == null || selectedRowIndices.size === 0) {
        return defaultRange;
      }

      const values = new Set([...defaultRange, ...selectedRowIndices]);
      return Array.from(values).sort((a, b) => a - b);
    },
  });

  useEffect(() => {
    onVirtualizerReady?.(rowVirtualizer);
  }, [onVirtualizerReady, rowVirtualizer]);

  // The empty state spans every column, so in a horizontally scrollable table the cell is as
  // wide as the full content and centers off-screen. Measure the visible scroll viewport (only
  // while empty) so the empty state can be sized to it and centered in view on both axes.
  const isEmpty = rows.length === 0;
  const [emptyStateSize, setEmptyStateSize] = useState<{ height: number; width: number }>({
    height: 0,
    width: 0,
  });
  useEffect(() => {
    const container = parentRef.current;
    if (container == null || !isEmpty) return;

    const updateSize = () => {
      setEmptyStateSize({ height: container.clientHeight, width: container.clientWidth });
    };
    updateSize();

    const observer = new ResizeObserver(updateSize);
    observer.observe(container);
    return () => observer.disconnect();
  }, [isEmpty]);

  const virtualItems = rowVirtualizer.getVirtualItems();

  // When fillWidth is true, use minWidth so table can stretch to fill container
  const tableWidth = fillWidth === true ? undefined : table.getTotalSize();
  const tableMinWidth = fillWidth === true ? table.getTotalSize() : undefined;

  return (
    <Table
      afterContent={afterContent}
      className={cn(className, "table-fixed")}
      containerClassName={containerClassName}
      containerRef={parentRef}
      style={{ ...cssVars, minWidth: tableMinWidth, width: tableWidth }}
    >
      <Table.Header className="sticky top-0 z-10 bg-wv-surface shadow-fake-border">
        {table.getHeaderGroups().map(headerGroup => (
          <Table.Row
            key={headerGroup.id}
            className={fillWidth === true ? "flex border-none" : "block border-none"}
            interactive={false}
          >
            {headerGroup.headers.map(header => {
              // Use header.column.id to match how CSS variables are set in useTableCSSVariables
              const headerSizeVar = columnSizeCss(header.column.id);
              return (
                <Table.Head
                  key={header.id}
                  className="inline-flex overflow-hidden p-0 shadow-fake-border"
                  colSpan={header.colSpan}
                  data-column-id={header.column.id}
                  style={{
                    ...getHeaderStickyStyles(header.column),
                    ...(fillWidth === true
                      ? {
                          flex: fillWidthFlex(
                            header.column,
                            table.getVisibleLeafColumns(),
                            headerSizeVar,
                          ),
                        }
                      : { width: headerSizeVar }),
                  }}
                >
                  {header.isPlaceholder
                    ? null
                    : flexRender(header.column.columnDef.header, header.getContext())}
                </Table.Head>
              );
            })}
          </Table.Row>
        ))}
      </Table.Header>

      <Table.Body
        className="relative"
        style={{
          // The virtualized rows are all absolutely positioned and contribute no
          // intrinsic height, so the body needs an explicit height for the table
          // (and its scroll container, and the sticky `<thead>`'s range of travel
          // within it) to size correctly. Only applied when there are rows so the
          // content-sized empty state keeps its default table layout.
          ...(rows.length > 0 && { height: `${rowVirtualizer.getTotalSize()}px` }),
          // Safari additionally ignores that specified height (and position:relative)
          // on a `table-row-group`, so `display: block` is needed there to make the
          // height apply; translateZ(0) forces it to act as a containing block for the
          // absolutely-positioned rows. Without it, internal-scroll (`h-full`) tables in
          // Safari only scroll as far as the rendered rows reach and the sticky
          // `<thead>` scrolls away with them.
          ...(rows.length > 0 && { display: "block" }),
          transform: "translateZ(0)",
        }}
      >
        {rows.length > 0 ? (
          virtualItems.map(({ index, size, start }) => {
            const row = rows[index];
            if (row == null) return null;

            return (
              <MemoizedTableRow
                key={row.id}
                cellSelection={cellSelection}
                columnOrder={columnOrder}
                expansion={expansion}
                fillWidth={fillWidth}
                hasAnyExpandableRows={hasAnyExpandableRows}
                isExpanded={row.getIsExpanded()}
                isSelected={row.getIsSelected()}
                onRowClick={onRowClick}
                parentIsExpanded={row.getParentRow()?.getIsExpanded()}
                row={row}
                rowBackgroundColor={getRowBackgroundColor?.(row.original, isDarkMode)}
                rowClassName={getRowClassName?.(row.original)}
                rowIndex={index}
                renderRowAction={renderRowAction}
                style={{
                  ...(fillWidth === true ? { display: "flex" } : {}),
                  height: `${size}px`,
                  position: "absolute",
                  top: 0,
                  transform: `translateY(${start}px)`,
                  width: "100%",
                }}
              />
            );
          })
        ) : (
          <Table.Row interactive={false}>
            <Table.Cell colSpan={columns.length} className="p-0">
              <div
                className="sticky left-0 flex min-h-64 w-full items-center justify-center"
                style={{
                  height: emptyStateSize.height > 0 ? emptyStateSize.height : undefined,
                  width: emptyStateSize.width > 0 ? emptyStateSize.width : undefined,
                }}
              >
                <DataTableEmpty />
              </div>
            </Table.Cell>
          </Table.Row>
        )}
      </Table.Body>
    </Table>
  );
}

/**
 * Renders a header cell for the table. Handles clicking to sort and resizing.
 */
DataTable.HeaderCell = DataTableHeaderCell;

/**
 * Renders a loading state for a table.
 */
DataTable.Loading = DataTableLoading;
