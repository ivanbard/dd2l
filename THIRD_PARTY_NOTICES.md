# UI icons

The standard adaptive workspace bundles React, React DOM, Mantine, Day.js and their
runtime dependencies. `npm run build:ui` retains the original license notices in
`ui/assets/workspace-LICENSE.txt` alongside the compiled local JavaScript and CSS.
No runtime CDN is used. The build uses esbuild; its source is a development dependency.

Navigation and workspace icons come from [Lucide](https://lucide.dev) 0.468.0 (square-pen, search, book-open, settings, circle-help, external-link, file-text and rotate-ccw). Stroke colors match the UI and the question mark is enlarged for smaller sizes. The [Lucide ISC license notice](ui/assets/LUCIDE-LICENSE.txt) covers the locally bundled SVGs.

# UI fonts

dd2l bundles Adobe's [Source Sans 3 v3.052R](https://github.com/adobe-fonts/source-sans/releases/tag/3.052R)
and [Manrope Semibold](https://github.com/googlefonts/manrope/tree/6f81ebecdf65e4463b798cc07b16a4f8d5216917)
under the SIL Open Font License 1.1. The original notices are included for
[Source Sans 3](ui/assets/source-sans-3-OFL.txt) and [Manrope](ui/assets/manrope-OFL.txt).

# Dot-matrix loading indicator

The app's 5×5 Origin Wave indicator is adapted from `DotmSquare12` (`@dotmatrix/dotm-square-12`), dot-matrix v1.5.0 by [zzzzshawn/matrix](https://github.com/zzzzshawn/matrix), as published at [Dot Matrix](https://dotmatrix.zzzzshawn.cloud/). `ui/loading.js` and the `dot-origin-wave` CSS preserve its origin, Manhattan ring delays, opacity curve and reduced-motion appearance in plain JavaScript/CSS. This adaptation is bundled for use inside dd2l, not offered as a standalone component or library. The indicator itself uses no React, Tailwind, registry CLI or external runtime.

The upstream license is retained below:

Custom Proprietary License

Copyright (c) 2026 dot-matrix contributors
All rights reserved.

Permission is granted to use this software, including in commercial and non-commercial products.

The following are strictly prohibited without prior written permission from the copyright holder:
1. Publishing, distributing, or presenting any component from this project as a standalone reusable component, or claiming it as part of another component library or similar reusable component collection.
2. Selling, sublicensing, renting, leasing, or otherwise commercializing any component from this project, whether modified or unmodified, as a standalone component offering.

Any use not expressly permitted by this license is prohibited.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES, OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT, OR OTHERWISE, ARISING FROM, OUT OF, OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

# Reference implementation

Authentication behavior and endpoint discovery were informed by [brightspace-mcp-server](https://github.com/RohanMuppa/brightspace-mcp-server), version 5.1.27, by Rohan Muppa. dd2l does not import or run that server. The applicable notice is retained here for attribution of the reference work:

MIT License

Copyright (c) 2026 Rohan Muppa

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
