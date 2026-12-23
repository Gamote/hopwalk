## 0.1.1

### Patch Changes

- TypeScript now takes the list as `readonly string[]` and its date as `string`, so `cloudflareRanges.includes(text)` compiles with any text. Before, the type was the list itself, and changed with every new list.
