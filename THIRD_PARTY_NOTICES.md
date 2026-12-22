# Third-party notices

Ayaz itself is under the [PolyForm Shield License 1.0.0](LICENSE). It bundles the following third-party software under the licenses noted below, which require their copyright notice and license text to stay with copies. Each package carries its own `LICENSE` file; the full texts are in the package sources.

Checked on 2026-11-16 against `frontend/package.json` and `go.mod` (direct dependencies only; transitive ones were not audited). The font and icon-mapping notices below were checked on 2026-12-12 against the bundled font and the upstream projects.

## Font

| Component | License | Notice |
|---|---|---|
| Symbols Nerd Font Mono v3.4.0, Nerd Fonts "Symbols Only" (`frontend/src/theme/fonts/SymbolsNerdFontMono.woff2`, SHA-256 `8efa6ba89f0a1f3eefde028f36aa64a13e36282e15ea0ca6929c664501037467`) | MIT, Copyright (c) 2014 Ryan L McIntyre | full MIT text in [SymbolsNerdFont-LICENSE](frontend/src/theme/fonts/SymbolsNerdFont-LICENSE) |

The bundled file is the Nerd Fonts symbols-only font, version 3.4.0, Mono, converted to WOFF2
(local family `Symbols Nerd Font Mono`, style Regular). Source:
https://github.com/ryanoasis/nerd-fonts. Nerd Fonts embeds glyphs from the sets below; they keep
their own licenses, and the MIT license of the patched font does not replace or override those
upstream licenses. The full license text is in the linked licence file next to the font.

| Set embedded in the font | License | Source |
|---|---|---|
| Codicons | CC BY 4.0 | https://github.com/microsoft/vscode-codicons |
| Devicons | MIT | https://github.com/vorillaz/devicons |
| Font Awesome | CC BY 4.0 | https://fontawesome.com/license/free |
| Font Awesome Extension | MIT | https://github.com/ryanoasis/nerd-fonts |
| Font Logos | Unlicense; Docker logo is a trademark of Docker, Inc. | https://github.com/lukas-w/font-logos |
| IEC Power Symbols | MIT | https://github.com/ryanoasis/nerd-fonts |
| Material Design Icons | Apache 2.0 | https://github.com/Templarian/MaterialDesign |
| Original Source (Seti-UI but modified) | MIT | https://github.com/jesseweed/seti-ui |
| Octicons | MIT | https://github.com/primer/octicons |
| Pomicons | SIL OFL 1.1 | https://github.com/ryanoasis/nerd-fonts |
| Powerline Extra Symbols | MIT | https://github.com/ryanoasis/nerd-fonts |
| Powerline Symbols | Free License | https://github.com/ryanoasis/nerd-fonts |
| Weather Icons | SIL OFL 1.1 | https://github.com/ryanoasis/nerd-fonts |

CC BY 4.0 attribution for the sets embedded in the font: Codicons, Copyright Microsoft
Corporation; Font Awesome, Copyright Fonticons, Inc. License:
https://creativecommons.org/licenses/by/4.0/. Changes: Nerd Fonts patched these glyphs into the
symbols font and this project converted that patched font to WOFF2; glyph outlines were not
redrawn. Nerd Fonts' own breakdown is at
https://github.com/ryanoasis/nerd-fonts/blob/-/license-audit.md.

## Icon mappings

The editor's built-in file, folder and symbol glyph tables (`frontend/src/theme/icons.ts`) follow
nvim-web-devicons by nvim-tree, MIT, Copyright (c) 2023 nvim-tree:
https://github.com/nvim-tree/nvim-web-devicons. The tables select codepoints and colours; the
glyph shapes come from the Nerd Font.

## MIT License

Copyright (c) 2014 Jesse Weed (Seti-UI / Original Source)
Copyright (c) 2014 Ryan L McIntyre (Nerd Fonts Original/custom and Nerd Fonts modifications)
Copyright (c) 2023 nvim-tree (nvim-web-devicons)
Copyright (c) 2026 GitHub Inc. (Octicons)
Copyright (c) Theodore Vorillas (Devicons)

Applies to the MIT-licensed sets in the table above: Devicons, Seti/Original Source, Octicons,
Nerd Fonts Original/custom, and the nvim-web-devicons mappings.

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

Devicons has no standalone upstream `LICENSE` file at the cited revision; its `package.json` and
README declare MIT. Font Awesome Extension, IEC Power Symbols and Powerline Extra Symbols are
listed as MIT by Nerd Fonts' license audit, but no separate copyright notice was verified locally;
their attribution is the Nerd Fonts audit entry, not a reconstructed notice.

## Apache License 2.0

Material Design Icons: Copyright (c) Pictogrammers and contributors. The upstream repository's
`LICENSE` is the "Pictogrammers Free License" and places the icons and fonts under Apache 2.0; no
separate `NOTICE` file was found at the cited revision.


                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.

## Go modules

| Module | License |
|---|---|
| github.com/wailsapp/wails/v3 | MIT, Copyright (c) 2018-Present Lea Anthony |
| github.com/creack/pty | MIT, Copyright (c) 2011 Keith Rarick |
| github.com/UserExistsError/conpty | MIT, Copyright (c) 2020 UserExistsError |
| github.com/sgtdi/fswatcher/v2 | MIT, Copyright (c) 2025 sgtdi |
| github.com/tetratelabs/wazero | Apache 2.0 (text above), Copyright 2020-2023 wazero authors |

## Frontend packages

| Packages | License |
|---|---|
| `@codemirror/*`, `@lezer/highlight` | MIT |
| `@replit/codemirror-vim`, `@replit/codemirror-indentation-markers` | MIT |
| `@xterm/xterm`, `@xterm/addon-*` | MIT |
| `@radix-ui/react-dialog`, `@radix-ui/react-tabs` | MIT |
| `@wailsio/runtime`, `markdown-it`, `react`, `react-dom` | MIT |
| `lucide-react` | ISC |
| `pdfjs-dist` | Apache-2.0 |
| `dompurify` | MPL-2.0 OR Apache-2.0 |
