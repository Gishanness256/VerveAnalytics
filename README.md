# Verve Analytics

**Analyse · Visualise · Decide**

Verve Analytics is a browser-based data analysis page with a chat interface. Ask a question, attach your files, and the answers appear in the conversation as text, tables and charts.

## Quick start

1. Keep `index.html`, `prompts.js`, `operations.js`, `parsers.js`, `export.js`, `language.js`, `ui.js` and `convert.js` in the same folder, then open `index.html` in a modern browser (Chrome, Edge, Firefox, Safari).
2. Click the **paperclip** at the bottom left of the text box and choose **Upload PNG**, **Upload PDF**, **Upload Data** or **Upload Word**. You can also drag a file onto the box, or paste a table into it.
3. Click the **paper plane** at the bottom right (or press Enter) to send. Files are organised automatically. Then type plain-text commands (see below), or `help` to list them.

No installation or build step is needed. The logo is embedded in the HTML file.

## Features

- **Chat layout:** Your questions and the answers sit in one thread. There are no separate result tabs.
- **File uploads:** Attach PNG, PDF, Excel, CSV, TSV, TXT, JSON, JSON Lines and Word files from the paperclip menu or by drag and drop. The menu closes when you choose an option, click elsewhere or press Escape.
- **Pasted data:** Paste a table (tab, comma, semicolon or pipe separated) or JSON into the text box.
- **Calculations:** Arithmetic, statistics, row-by-row calculations and several steps in one message.
- **Unrecognised messages:** The page lists your columns and offers example questions to tap.
- **Questions that work:** Mention a column name to focus on it, and use words like `total`, `average`, `highest` or `lowest`. For example: "Which sales is highest?"
- **Suggestion buttons:** Quick follow-up questions appear under each answer.
- **Files tab:** Preview everything you have attached, including the first 20 rows of each sheet.
- **Light and dark mode:** The page follows your device setting.

## What works today

| File type | Status |
|-----------|--------|
| Excel (`.xlsx`, `.xls`), CSV, TSV, TXT, JSON (`.json`, `.jsonl`), Word (`.docx`), PDF with selectable text | Restructured and analysed in the browser |
| PNG | Can be attached and previewed. Reading the contents needs an AI service. |

PNG images and scanned PDFs need an AI/OCR service. Open-ended questions answered in words also need one.

## Reading data (parsers.js)

- Quoted CSV values may contain commas and line breaks.
- In Excel, CSV, TSV, delimited TXT, JSON and pasted data, dates such as `25/12/2026` and Excel date cells become `YYYY-MM-DD`, so they sort correctly. An ambiguous date such as `03/04/2026` is read as day/month unless other values in that column show month/day.
- Nested JSON fields become columns such as `customer.name`.
- A TXT file without a clear delimiter is passed to `prompts.js` as lines of text.
- Word and PDF files are read by `prompts.js`.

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

If `prompts.js` is missing, uploading a file shows a message asking you to keep it beside the page. The scripts load in this order: `prompts.js`, `operations.js`, `parsers.js`, `export.js`, `language.js`, `ui.js`, `convert.js`.

## Everyday questions (language.js)

`language.js` answers questions such as `who has the highest maths`, `top 3 students in english`, `how many students are in S1`, `average maths of girls`, `who failed maths` (pass mark 50), `add total for each student` and `grade students by average`. It matches column names and cell values; it is not an AI model, so wording far from these patterns gets a list of suggestions.

## Calculations and multi-step commands (operations.js)

| Goal | Example |
|------|---------|
| Calculator (no file needed) | `what is 15% of 200,000` |
| Change a column | `increase Salary by 10%`, `add 500 to Fees`, `round Total to nearest 100` |
| Combine columns | `multiply Price by Qty`, `subtract Cost from Revenue` |
| Across each row | `total of Maths, English and Science` |
| Row by row | `running total of Sales by Region`, `percentage change in Sales`, `3 row moving average of Sales` |
| Numbering and blanks | `number the rows from 101`, `fill down Region` |
| Statistics | `median of Score`, `standard deviation of Score by Class`, `90th percentile of Score`, `summary` |
| Several steps | `remove duplicates, sort by Date then add running total of Amount` |

If one step fails, none of the steps are applied. One `undo` reverses the whole chain.

## Downloads (export.js)

Type `download` followed by `excel`, `csv`, `tsv`, `json`, `text`, `markdown`, `word` or `pdf`. There are also buttons for Excel, CSV, Word and PDF under answers that show a table.

- Word downloads are `.doc` files.
- The PDF font supports Latin characters only. Use Word or Excel for other scripts.
- In CSV and TSV files, text that looks like a formula gets a leading apostrophe.

## Privacy

Your files and pasted data are read and calculated in your browser. Nothing is uploaded to a server.

## Requirements

- A modern browser.
- An internet connection to load these external resources:
  - [SheetJS](https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js) (Excel files)
  - [mammoth](https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js) (Word files)
  - [pdf.js](https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js) and its [worker](https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js) (PDF files)
  - [jsPDF](https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js) and [jsPDF-AutoTable](https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js) (PDF downloads)
  - Google Fonts (Montserrat). The page falls back to system fonts if it cannot load.

To work fully offline, download the scripts, point the `<script src="...">` lines to the local copies, and change the `WORKER` address in `prompts.js`.

## Connecting an AI service (optional)

To read PNG images or answer questions in words, edit the `command(input)` function in `ui.js`. Send the question and the attached files to your chosen AI API, then write the response into the chat bubble `a` with `el('p', responseText, a)`. Keep any API key on a server you control rather than in this file.

## Project structure

```
index.html   The chat page: markup, styles and embedded logo
prompts.js             The plain-text command engine
operations.js          Arithmetic, statistics and multi-step commands
parsers.js             Reads data files and pasted tables
export.js              Downloads tables in different formats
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
