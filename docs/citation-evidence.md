# Find evidence in a cited PDF

Click a citation to open its paper in the sidebar. Choose **Find evidence** to search the open PDF locally. Use **Edit claim** if the selected sentence needs more context, or enter a claim if PaperPane couldn’t read one. The arrows move between passages. Select the page number to return to a passage after scrolling.

A **Local text match** means the passage shares search terms with the claim. Read the surrounding text before drawing conclusions. A single citation can refer to several studies. For a group such as [1, 2], click each number to examine that paper separately.

## Optional model checks

Choose **Check with** the selected model to send the displayed claim, citation label and up to 12 passages from that PDF. The separate checkbox allows automatic checks on future citation clicks for that model. It starts off. Clear the checkbox or choose **Turn off automatic citation checks** in the document menu to disable it before opening another citation. Changing the selected model does not transfer permission. Editing a claim only runs a local search.

The model can identify up to four sentences by number. PaperPane uses the PDF’s own text and page coordinates. Each proposed sentence has one of four labels.

- **Possible support** indicates direct evidence for the specific claim.
- **Qualification** points to narrower conditions, uncertainty or a limitation.
- **Possible conflict** identifies a result that may contradict the claim.
- **Inconclusive** means the passages leave the question open.

These are model judgments about a shortlist. A check can miss relevant evidence, especially when wording differs or the result appears in an image, table or formula. An empty result says nothing about the rest of the paper. Verify the paper’s identity and the surrounding text.

## Scope and privacy

Finding an available copy of the cited paper still uses PaperPane’s existing citation lookup. Once that PDF is available, local passage search works offline. A model check sends no file paths, PDF files, images, other sidebar items or notes. It uses the same model selection and cancellation mechanism as questions.

Only a unique match on the selected page in a single reading column gets a highlight. Repeated or unlocatable text opens the page without guessing. Scans need a searchable text layer. Highlights and model results disappear when the evidence panel closes. They are never saved as annotations. Opening a saved sidebar or choosing a different PDF does not start a check.

## Verification

Run the following from the project root. The browser test uses synthetic PDFs and simulated model replies, including late replies and failed checks. It does not sign in or contact a model.

```sh
node --test tests/citation-evidence.test.mjs
npm run build
node tests/citation-evidence-ui.mjs
```
