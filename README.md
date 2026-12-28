# Verve Analytics

**Analyse · Visualise · Decide**

Verve Analytics is a single-file data analysis page with a chat interface. Ask a question, attach your files, and the answers appear in the conversation as text, tables and charts.

## Quick start

1. Open `verve-analytics.html` in any modern browser (Chrome, Edge, Firefox, Safari).
2. Click **Upload Excel** and choose an `.xlsx`, `.xls` or `.csv` file, or drag a file onto the prompt box.
3. Type a question, or leave it blank for a general summary, then press **Send** (or Enter).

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
| Excel (`.xlsx`, `.xls`) and CSV | Fully analysed in the browser |
| PNG | Can be attached and previewed. Reading the contents needs an AI service. |
| PDF | Can be attached. Reading the contents needs an AI service. |

Questions are matched against your column names and a few keywords. Open-ended questions answered in words also need an AI service.

## Privacy

Spreadsheet files are read and calculated in your browser. Nothing is uploaded to a server.

## Requirements

- A modern browser.
- An internet connection on first load, for two external resources:
  - [SheetJS](https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js) (reads Excel files)
  - Google Fonts (Montserrat). The page falls back to system fonts if it cannot load.

To work fully offline, download the SheetJS script, place it next to the HTML file, and change the `<script src="...">` line to point to it.

## Connecting an AI service (optional)

To read PNG and PDF files or answer questions in words, edit the `reply(a, text, sent)` function in the `<script>` section. Send the question and the attached files to your chosen AI API, then write the response into the chat bubble `a` with `el('p', responseText, a)`. Keep any API key on a server you control rather than in this file.

## Project structure

```
verve-analytics.html   The whole app: markup, styles, script and embedded logo
README.md              This file
```

## Limitations

- Only the first 10 rows are charted and the first 20 rows are previewed on the Files tab.
- The chart and statistics use number columns only. A column needs numbers in at least half of its rows.
- The first column is used as the row label.
- Files and the conversation are kept in memory only, so refreshing the page clears them.

## Customising

- **Colours:** Edit the CSS variables at the top of the `<style>` block (`--g`, `--lime`, `--soft` and so on).
- **Tabs:** Change the list near the top of the script that creates the Chat, Files and About tabs.
- **Suggestions:** Edit the array of button labels at the end of the `reply` function.
