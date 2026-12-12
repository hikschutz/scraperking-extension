# ScraperKing — Unified Web Extractor (v2.0.0)

Extensão para **Brave / Chrome (Manifest V3)** que unifica em um único painel lateral:

- **Capturar Tudo (1 Clique):** executa os 4 extratores na aba aberta e empacota em `.zip`.
- **Markdown Limpo (`.md`):** remove menus, rodapés e anúncios, gerando Markdown com metadados YAML (`modules/clipper-md.js`).
- **DESIGN.md (PT-BR):** extrai paleta por papel visual, tipografia, raios, sombras e variáveis CSS `:root` (`modules/design-md.js`).
- **Clonar HTML (SingleFile):** embute estilos, fontes, imagens e `<canvas>` em um único `.html` autocontido offline (`modules/singlefile.js`).
- **Mídias em Lote:** coleta imagens em maior resolução (`srcset`, lazy-load, SVG e fundos CSS) com filtro por tamanho e download em lote (`modules/inspector.js`, `modules/media-batch.js`).

## Instalação no Brave / Chrome

1. Abra `brave://extensions` (ou `chrome://extensions`).
2. Ative o **Modo do desenvolvedor** no canto superior direito.
3. Clique em **Carregar sem compactação** e selecione a pasta raiz deste repositório.
