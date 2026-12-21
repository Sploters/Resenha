# Licenças do Resenha Next

O app nativo (`next/app`) usa bibliotecas de código aberto. A lista completa, com nome, versão e licença de cada uma, está em [`app/avisos.txt`](app/avisos.txt). Ela também aparece no app, em "Licenças de código aberto", e o CI confere se está em dia (`node next/avisos.mjs --check`).

Quando a mesma biblioteca oferece mais de uma licença ("MIT OR Apache-2.0"), o Resenha Next usa a primeira permissiva da lista. Nenhuma biblioteca é usada sob GPL.

## Textos das licenças

- **MIT**: texto abaixo. Os avisos de copyright de cada biblioteca ficam no pacote dela em crates.io.
- **Apache-2.0**: https://www.apache.org/licenses/LICENSE-2.0
- **BSD-2-Clause** e **BSD-3-Clause**: https://opensource.org/license/bsd-2-clause e https://opensource.org/license/bsd-3-clause
- **ISC**: https://opensource.org/license/isc-license-txt
- **Zlib**: https://opensource.org/license/zlib
- **BSL-1.0**: https://www.boost.org/LICENSE_1_0.txt
- **Unicode-3.0**: https://www.unicode.org/license.txt
- **CDLA-Permissive-2.0**: https://cdla.dev/permissive-2-0/
- **OFL-1.1** e **Ubuntu Font Licence 1.0** (fontes padrão do egui): https://openfontlicense.org e https://ubuntu.com/legal/font-licence
- **Unlicense** e **0BSD**: https://unlicense.org e https://opensource.org/license/0bsd
- **SQLite** (vai dentro do `libsqlite3-sys`, para o histórico das conversas no PC): domínio público, https://sqlite.org/copyright.html
- **libopus** (vai dentro do `opusic-sys`, para a voz): BSD-3-Clause, Copyright Xiph.Org Foundation, Skype Limited, Octasic, Jean-Marc Valin, Timothy B. Terriberry, CSIRO, Gregory Maxwell, Mark Borgerding, Erik de Castro Lopo e outros; texto completo em https://opus-codec.org/license/

### MIT

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Código de outros projetos

Nenhum código foi copiado de outros projetos até aqui: as bibliotecas entram como dependências do Cargo. Quando algum trecho do Serein (MIT/Apache-2.0) ou do `crates/voice` do RustCord (MIT/Apache-2.0) for aproveitado, o arquivo leva o aviso de origem e a licença entra nesta lista. Do resto do RustCord (PolyForm Noncommercial) nada é usado.
