# Verve Analytics

**Analyse · Visualise · Decide**

Verve Analytics is a single-file data analysis page with a chat interface. Ask a question, attach your files, and the answers appear in the conversation as text, tables and charts.

## Quick start

1. Keep `verve-analytics.html` and `prompts.js` in the same folder, then open the HTML file in any modern browser (Chrome, Edge, Firefox, Safari).
2. Click **Upload Excel**, **Upload Word** or **Upload PDF** and choose a file (`.xlsx`, `.xls`, `.csv`, `.docx`, `.pdf`), or drag a file onto the prompt box.
3. Send with a blank prompt to restructure the file, then type plain-text commands (see below). Type `help` to list them.

No installation or build step is needed. The page is one self-contained file with the logo embedded.

## Features

- **Chat layout:** Your questions and the answers sit in one thread. There are no separate result tabs.
- **File uploads:** Attach PNG images, PDF documents and Excel or CSV worksheets, using the buttons or drag and drop.
- **Spreadsheet analysis:** Each answer includes a table of totals, averages, lowest and highest values, plus a bar chart of the first 10 rows.
- **Questions that work:** Mention a column name to focus on it, and use words like `total`, `average`, `highest` or `lowest`. For example: "Which sales is highest?"
- **Suggestion buttons:** Quick follow-up questions appear under each answer.
- **Files tab:** Preview everything you have attached, including the first 20 rows of each sheet.
- **Light and dark mode:** The page follows your device setting.

## What works today

| File type | Status |
|-----------|--------|
| Excel (`.xlsx`, `.xls`), CSV, Word (`.docx`), PDF with selectable text | Restructured and analysed in the browser |
| PNG | Can be attached and previewed. Reading the contents needs an AI service. |

PNG images and scanned PDFs need an AI/OCR service. Open-ended questions answered in words also need one.

## Plain-text commands (prompts.js)

`prompts.js` turns the chat into a command line for your data. Column names are matched without caring about capitals, and small typos are corrected or suggested. Every change can be reversed with `undo`.

### 1. Restructure scrambled data

Uploaded files are organised automatically. Label and value lists (`Name: Amina`), pipe, tab, comma or semicolon text, Word tables, PDF tables and sheets with title rows all become one table, with a column per label and a row per record. Numbers such as `$1,200`, `UGX 5,000` or `12%` become real numbers. For unlabelled values that run one after another, tell it the layout:

- `restructure`
- `restructure into 4 columns`
- `restructure with columns Name, Age, City`

### 2. Sort and rank

- `sort by Sales descending`, `sort by Name`, `rank by Score`
- `sort by Region then by Sales high to low`
- `top 5 by Sales`, `bottom 3 by Cost`, `first 10 rows`
- `add rank column by Sales`

### 3. New columns with IF logic, sums and maths

Use `add column NAME = formula`. Write formulas in plain words or Excel style.

| Goal | Command |
|------|---------|
| Arithmetic | `add column Total = Price * Qty`, `add column Profit = Revenue minus Cost` |
| Percentage | `add column Commission = 10% of Sales` |
| IF / else-if | `add column Status = if Sales > 1000 then High else if Sales > 500 then Medium else Low` |
| IF with and / or | `add column Flag = if Sales at least 500 and Region is North then Yes else No` |
| Excel IF | `add column Tier = IF(Sales>=1000,"Gold",IF(Sales>=500,"Silver","Bronze"))` |
| Share of total | `add column Share = Sales / sum of Sales` |
| Group total | `add column Region Total = sum of Sales by Region` |
| Conditional sum | `add column North Sales = SUMIF(Region,"North",Sales)` or `sum of Sales where Region is North` |
| Running total | `add column Running = running total of Sales` |
| Rounding | `add column Net = ROUND(Sales*0.85, 1)` |

Comparisons: `>`, `<`, `>=`, `<=`, `=`, `!=`, `is`, `is not`, `greater than`, `less than`, `at least`, `at most`, `contains`, `starts with`, `ends with`. Functions: `IF, AND, OR, NOT, SUM, AVERAGE, MIN, MAX, COUNT, MEDIAN, SUMIF, COUNTIF, AVERAGEIF, CUMSUM, RANK, ROUND, ABS, SQRT, POWER, MOD, INT, UPPER, LOWER, LEN, CONCAT`.

Parameter rules: one argument such as `SUM(Sales)` totals the whole column, several arguments such as `SUM(Price, Tax)` add across the row. Put text values in quotes inside functions (`"North"`). `sum of Price * Qty` reads as `(sum of Price) * Qty`, so write `sum of (Price * Qty)` to total a calculation. A percentage on its own is a fraction (`10%` is `0.1`), and `10% of Sales` multiplies.

### 4. Summaries, filters and tidy-up

- `total Sales by Region`, `average Score per Class`, `what is the average of Sales`
- `keep rows where Sales > 100`, `remove rows where Region is North`
- `remove duplicates`, `rename column Qty to Quantity`, `delete column Notes`
- `show columns`, `show table`, `use sheet 2`
- `undo`, `reset`, `download excel`, `download csv`

Reading Word and PDF files uses the mammoth and pdf.js libraries, loaded from cdnjs along with SheetJS. If the page is opened without `prompts.js` beside it, it shows a message asking you to keep the files together.

## Privacy

Spreadsheet files are read and calculated in your browser. Nothing is uploaded to a server.

## Requirements

- A modern browser.
- An internet connection on first load, for two external resources:
  - [SheetJS](https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js) (reads Excel files)
  - Google Fonts (Montserrat). The page falls back to system fonts if it cannot load.

To work fully offline, download the SheetJS script, place it next to the HTML file, and change the `<script src="...">` line to point to it.

## Connecting an AI service (optional)

To read PNG images or answer questions in words, edit the `legacyReply(a, text, sent)` function in the `<script>` section. Send the question and the attached files to your chosen AI API, then write the response into the chat bubble `a` with `el('p', responseText, a)`. Keep any API key on a server you control rather than in this file.

## Project structure

```
verve-analytics.html   The chat page: markup, styles and embedded logo
prompts.js             The plain-text command engine, loaded by the page
README.md              This file
```

## Limitations

- Chat tables show 10 rows at first, with a button to show all rows. Charts cover the first 10 rows.
- The chart and statistics use number columns only. A column needs numbers in at least half of its rows.
- The first column is used as the row label.
- Files, the conversation and your changes are kept in memory only, so refreshing the page clears them. Download your table first.
- Scrambled data is organised using labels, delimiters and the column layout you give. It does not guess columns from the meaning of unlabelled values.
- PDF tables are rebuilt from text positions, so complex layouts may need `restructure into N columns`.

## Customising

- **Colours:** Edit the CSS variables at the top of the `<style>` block (`--g`, `--lime`, `--soft` and so on).
- **Tabs:** Change the list near the top of the script that creates the Chat, Files and About tabs.
- **Suggestions:** Edit the array of button labels at the end of the `reply` function.
