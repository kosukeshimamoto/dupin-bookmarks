# Bookmarks for Dupin

A [Dupin](https://github.com/x-ryoppippi/dupin) extension that searches your Safari bookmarks, Safari's Reading List and your Google Chrome bookmarks across profiles. Type `bm`, a space and part of a bookmark's title, site or folder.

- **Enter** opens a bookmark in the browser it comes from: Safari, or Chrome in the profile it belongs to.
- **⌘K** also offers **Open in Default Browser** and **Copy URL**.
- Each row shows its folder and, with more than one browser or profile, where it comes from. Reading List items show when you added them and, selected, their preview.

## Install

```sh
dupin ext install github:kosukeshimamoto/dupin-bookmarks
```

Turn on **Bookmarks** in Dupin Settings → Extensions and type `bm`. Dupin asks once for each browser: **Allow** the ones you use and **Deny** the rest, which are then never read or asked about again. Change your mind in Settings → Extensions → Bookmarks.

| Browser | What to allow                                                                  |
| ------- | ------------------------------------------------------------------------------ |
| Safari  | `exec:safari-bookmarks` (plutil reads `~/Library/Safari/Bookmarks.plist`), and Full Disk Access for Dupin |
| Chrome  | `files:chrome-bookmarks` (reads `Local State` and each profile's `Bookmarks`); not asked without Chrome |

Opening a bookmark asks once more, for `exec:open-in-safari` or `exec:open-in-chrome`.

**Full Disk Access.** macOS protects Safari's bookmarks, so Dupin needs System Settings → Privacy & Security → Full Disk Access, as Alfred and Raycast do; until it has it, `bm` shows a row saying so. It lets Dupin, and the programs it runs for you, read all your protected data, such as Mail and Messages. Rather not? Deny or revoke `exec:safari-bookmarks`.

Safari's bookmarks reach the extension as plutil's XML, up to 1 MiB; a Reading List too long for that loses its last items.

## Develop

```sh
dupin ext dev .     # keep a live copy in Dupin's extensions folder
dupin ext check .
dupin ext test .    # replay fixtures/ with synthetic Safari and Chrome data
```

## License

[MIT](./LICENSE)
