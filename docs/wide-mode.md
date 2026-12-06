# Wide pages and layout enhancers

Settings › Plugin manager lays out responsively: its Installed and Discover grids add columns as the page grows. A layout
enhancer such as Wide Mode can therefore widen the page. Two small contracts connect them; neither is a dependency, and
without an enhancer both are inert.

## The page opts in

The page root (`.oxm-page` in `src/gui/page.tsx`) carries `data-wide-mode`. An enhancer that widens only pages that say
they cope with width reads that attribute.

## Card size

The grid's card minimum is 250px (`GRID_MIN` in `src/gui/chunks.ts`). A page enhancer may set the custom property
`--wide-mode-card-min` on the page to ask for larger cards: `styles.ts` reads it with the 250px as the fallback, and caps it so
that two columns always fit (`effectiveMin`), so a larger card size cannot take columns from a page that was not made wider.
The column count the windowed list works out (`gridColumns`) uses the same property and the same cap.

## Chunks are whole rows

Discover draws results in chunks, and each chunk is a grid of its own. A chunk that is not a whole number of rows ends in a
row with holes in it: 12 cards in 8 columns are 8 and 4. The grid's chunk is therefore the smallest whole number of rows that
holds 12 cards (8 columns: 16, 7: 14, 5: 15), from the column count read from the width of the results box with a debounced
`ResizeObserver`. The list layout keeps 12. The rule is covered in `test/chunks.test.ts`.

## Measured

On OpenCode Desktop 2.4.5 with Wide Mode and a card size of 380px, in an isolated profile. Without Wide Mode the page is the
app's own 728px column with two cards of about 358px.

| Window | Columns | Card width | Chunk size |
| --- | --- | --- | --- |
| 3072px | 5 | 414px | 15 |
| 2560px | 4 | 418px | 12 |
| 1920px | 3 | 391px | 12 |
| 1600px | 2 | 464px | 12 |
| 1280px | 2 | about 354px (native) | 12 |

No chunk ended in a short row at any width from 900px to 3072px.
