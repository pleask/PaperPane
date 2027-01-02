# Charts and tables in PaperPane

## Try the built-in guide

Click **Table 1** on the first page. Under the copy in the sidebar, choose **View as chart**. The first chart compares accuracy by method. Change **Value** to **Errors** to see how the counts compare.

Click **Figure 1**, then **View as table**. The two data labels read 80% and 90%. The scale also has five printed percentages. Only the two values paired with method names should be in the table. Click a value in the grid to highlight its location on the original. Hover over a bar or point to check its source.

## Bring your own data

- Pin a PDF table or figure by clicking its link or the object itself. Pin a reading suggestion before converting it. For objects that span pages, open one page at a time.
- For an unlinked object, drag through its rows in the PDF margin. Choose **Add to sidebar**, then **Explore data**. Keep the selection tight around the table or chart.
- In the main view of a saved webpage, use **View as chart** under a simple HTML table.
- If the numbers are missing or unclear, type them into the grid or paste tab-separated rows from a spreadsheet, starting at the selected cell. The grid supports up to 120 rows, 16 columns and 500 characters per cell.

## Check the conversion

The original stays beside the chart. Enlarge the PDF crop to inspect small print. Check the header, row order, alignment, labels, units and any gaps before copying. Correct a cell directly, add or remove rows and columns, or use **Reset** to start over. A coloured edge marks an edited value. **First row as headers** determines whether the chart includes that row as data.

- **Bar** compares one numeric column by label. The axis includes zero.
- **Line** uses increasing numeric X values. Missing Y values break the line.
- **Scatter** accepts numeric X and Y pairs in any order.

The chart displays one series at a time. Percentages keep their printed magnitude. For example, 0.9 in a column labelled **Accuracy (%)** means 0.9%. PaperPane accepts plain decimals, scientific notation and common unit suffixes. It asks for review if units conflict or values contain unsupported notation such as uncertainties, footnote marks, decimal commas and inequalities. Empty cells, dashes, N/A, NA and two dots count as missing values. They stay in the grid and CSV.

**Copy chart** puts a PNG on the clipboard. **Copy CSV** copies the entire grid, including its first row and any edits. Spreadsheet formula prefixes are escaped with a leading apostrophe, except for recognised signed quantities. If the clipboard is unavailable, the CSV appears for manual copying. Edits last until you close the dialog. The original paper and the saved webpage stay unchanged.

## Limits

PDF tables are reconstructed from the positions of selectable text. A split or joined text run, spanning cell, multiline heading, footnote or multi-column layout can confuse the alignment. Simple HTML tables need the same number of cells in every row. Merged cells or embedded images need manual review.

Chart conversion pairs printed labels on simple horizontal or vertical bar charts. **Category** and **Value** are editable headings. Axis ticks, multiple series, repeating labels and legends can be ambiguous. Check the matches against the printed chart. PaperPane does not infer a value from a bar length or a point on a curve, recover underlying observations or perform OCR. For scans and unlabelled plots, enter known values or paste the source data if available.

Conversion runs locally without a model or sign-in. Existing settings for explaining text selections still apply when selecting material in the reader.

## Verification

Run the following commands in the repository after installing dependencies.

    npm run build
    node --test tests/chart-tables.test.mjs
    node tests/chart-tables-ui.mjs

The UI test uses the guide, a generated PDF and a saved article fixture. It blocks external requests and writes screenshots under work/.
