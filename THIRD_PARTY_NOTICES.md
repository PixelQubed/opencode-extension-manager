# Third-party notices

This project adapts code and design from two MIT-licensed OpenCode plugins. Each adapted file names its
origin in a header comment. Both licences were verified from the upstream repositories on 2026-12-04.

| Upstream | Revision inspected | Licence | What was reused |
| --- | --- | --- | --- |
| [lay-wang/opencode-plugin-market](https://github.com/lay-wang/opencode-plugin-market) | `c15458657487b167f9464aed9c298cf21bf04dff` (0.2.1) | MIT | Package-name matching (`samePackage`, `localSpec`, `newer`), catalogue filter model (category, maintenance, OpenCode version, recency, stars), install confirmation, update-all-one-at-a-time, Settings page and command entry |
| [meiyx7/opencode-plugin-hub](https://github.com/meiyx7/opencode-plugin-hub) | `2437b398a0b42ee3d08f035678a83858b73487ed` (0.6.6) | MIT | Enablement-rule evaluation (`-id`, `*`, `prefix.*`), official-CLI runner and output classification, JSONC single-node config editing with atomic, drift-checked writes, npm packument and README handling, staged mutation reporting (command, config, runtime) |

Not reused: lay-wang's `plugins-index.json` catalogue source (the endpoint now returns HTTP 404), its
macOS-only CLI discovery, and meiyx7's curated registry snapshot, mirror switching and custom styling.

`jsonc-parser` 3.3.1 (MIT, Microsoft) is bundled into `dist/gui-experimental.cjs`; its licence is reproduced below. It
is the only third-party code in the bundle: `solid-js`, `effect`, `electron` and `@opencode/plugin` are provided by
OpenCode at run time and are not shipped. The test plugin used for Git qualification is not part of the package.

## lay-wang/opencode-plugin-market

```
MIT License

Copyright (c) 2026 lay-wang

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## meiyx7/opencode-plugin-hub

```
MIT License

Copyright (c) 2026 meiyx7

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## jsonc-parser 3.3.1

```
The MIT License (MIT)

Copyright (c) Microsoft

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
