# 0014 V6 bibliography, copy and export

Status: accepted

## The list

citeproc's own bibliography, `makeBibliography({ include })`, sorts the entries; each one then gets MLA's entry rules (`finish`, shared with a single entry), so the list and a single copy give the same bytes. An item in a collection is left out and the collection stands for it; the item is still cited on its own in notes.

The copy is the list whole: its title, then each entry as a paragraph with the hanging indent written inline (`margin:0 0 0 0.5in;text-indent:-0.5in`) and citeproc's classes turned into fixed inline styles, since Docs and Word drop classes. Each entry is purified first (R4). Annotations follow their entry, indented, as plain text. Question chips and the annotation prompt are on screen only.

Annotated and split are project options (`meta.bibliography`), both on by default for an NHD project. Split headings: Primary Sources, Secondary Sources, and Not Marked Primary or Secondary for the rest, so nothing drops out of the list unmarked.

An annotation is a `Y.Text` edited by replacing only the changed middle, so two devices editing different parts of it keep both edits.

## Export

The list as a web page (the paste's HTML in a document), RTF (italics and the rest as RTF groups, the hanging indent as `\li720\fi-720`, every non-ASCII character as `\uN?`), or plain text. Every source as CSL-JSON (the stored items with their text unescaped, so the file reads back into Quotato as the same sources) or RIS, through citation-js, which the importer already loads. The export module loads on demand. A source the style prints nothing for (MLA with no title or author) is flagged in place and in the check panel.

## Copies

`doc.getMap('copies')` remembers the plain text each copy gave, keyed `"<source> <style> <mode>[@<note>] [<label> <value>]"`. Writes use their own transaction origin, so a copy never lands on the undo stack. A Chicago note is Full until one of the source's notes has been copied in that style, after a reload too; a choice made in the UI holds until the next copy. The Notes and Read menus offer both notes on every copy. Every remembered copy is rendered again whenever the project changes; one that now reads differently (a new source disambiguates it, a field was edited) is flagged in the check panel, in Sources and in Quick cite, with Copy the new one, which also clears the warning. Only the text is kept and compared, so a change in italics alone doesn't warn.

## Indirect quotes

The speaker stays a stub on the note (0013). MLA puts the name in the parenthetical as citeproc's prefix: "(Alexander Pope qtd. in Damrosch 239)". Chicago renders the stub as a `document` in an engine of its own, so it never disambiguates against the project's sources, then joins it to the source's note with "quoted in", the stub's closing period becoming a comma inside the quotation marks. citeproc's cluster can't do this join itself: the style's delimiter is "; ". A stub with no title or year cites the person by name. `copy.json`'s four cases pass byte for byte.

The speaker is typed as a first and last name, where they said it and the year, in New note, Add a quote and on a Read card (a highlight is saved from the selection, so it's set after). Stored as the form stores a typed field, since it goes to citeproc; a backup checks its shape and refuses markup in it (F012, F013). An indirect quote's copies are remembered under the note, apart from the source's own copies of the same page.

## Not done

- Chicago 18: its CSL file is a download that hasn't been approved; chicago18.json's cases wait.
- The paste test in Docs on a Chromebook and in Word on the web and desktop: an owner task.
