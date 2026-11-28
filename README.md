# Bookmarks for Dupin

A [Dupin](https://github.com/x-ryoppippi/dupin) extension that searches your Safari bookmarks, Safari's Reading List and your Google Chrome bookmarks across profiles. Type `bm`, a space and part of a bookmark's title, site or folder.

- **Enter** opens a bookmark in the browser it comes from: Safari, or Chrome in the profile it belongs to. A preference makes it open in your default browser instead.
- **⌘K** also offers **Open in Default Browser** (or the bookmark's own browser) and **Copy URL**.
- Each row shows its folder and, with more than one browser or profile, where it comes from. Reading List items show when you added them and, selected, their preview.

## Install

```sh
dupin ext install github:kosukeshimamoto/dupin-bookmarks
```

Turn on **Bookmarks** in Dupin Settings → Extensions, then turn on the browsers to search: **Search Safari bookmarks**, **Search Chrome bookmarks** or both. Both start off; a browser that is off is never read and asks for nothing.

| Setting                 | What to allow                                                                  |
| ----------------------- | ------------------------------------------------------------------------------ |
| Search Safari bookmarks | `exec:safari-bookmarks` (plutil reads `~/Library/Safari/Bookmarks.plist`), and Full Disk Access for Dupin |
| Search Chrome bookmarks | `files:chrome-bookmarks` (reads `Local State` and each profile's `Bookmarks`)   |
| Open in Source browser  | `exec:open-in-safari`, `exec:open-in-chrome`                                    |

**Full Disk Access.** macOS protects Safari's bookmarks, so Dupin needs System Settings → Privacy & Security → Full Disk Access, as Alfred and Raycast do; until it has it, `bm` shows a row saying so. It lets Dupin, and the programs it runs for you, read all your protected data, such as Mail and Messages. Rather not? Turn off **Search Safari bookmarks**.

## Preferences

| Preference                                       | Options                          | Default        |
| ------------------------------------------------ | -------------------------------- | -------------- |
| Search Safari bookmarks (needs Full Disk Access) | On, off                          | Off            |
| Include Safari Reading List                      | On, off                          | On             |
| Search Chrome bookmarks                          | On, off                          | Off            |
| Chrome profiles                                  | All profiles, Last used profile  | All profiles   |
| Open bookmarks in                                | Source browser, Default browser  | Source browser |

Safari's bookmarks reach the extension as plutil's XML, up to 1 MiB; a Reading List too long for that loses its last items.

## Develop

```sh
dupin ext dev .     # keep a live copy in Dupin's extensions folder
dupin ext check .
dupin ext test .    # replay fixtures/ with synthetic Safari and Chrome data
```

## License

[MIT](./LICENSE)
