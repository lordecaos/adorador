# Adorador 🔥

Programa gratuito de louvor e projeção para igrejas, feito para ajudar quem cuida do som e da projeção nos cultos.

Inspirado no Louvor JA, o Adorador usa vídeos do YouTube direto da internet, sem precisar guardar todos os arquivos no computador da igreja.

## Baixar e instalar (Windows)

1. Abra a aba **Releases** deste repositório e baixe o instalador `Adorador-Setup-*.exe` mais recente.
   - Se ainda não houver release, abra a aba **Actions**, entre na execução mais recente de **Build Windows (.EXE)** e baixe o artifact **Adorador-Windows** (vem zipado, com o `.exe` dentro).
2. Execute o instalador. Como o programa ainda não tem assinatura digital paga, o Windows pode mostrar “O Windows protegeu o seu PC”: clique em **Mais informações → Executar assim mesmo**.
3. Abra o **Adorador** pelo atalho na área de trabalho.

## Atualização automática

Ao abrir, o Adorador confere sozinho se saiu versão nova nas **Releases** deste repositório. Se tiver, ele avisa na tela do operador (painel *🔄 Atualizações*): toque em **Baixar atualização**, acompanhe o progresso e depois em **Instalar e reiniciar**. O instalador roda por cima e **suas abas e dados ficam salvos**. Também dá para conferir na hora pelo botão **Verificar atualizações**. Como o programa ainda não tem assinatura digital paga, o Windows pode pedir **Mais informações → Executar assim mesmo** também na atualização.

## Como usar

- **Abas por culto** — a instalação nova já vem com **Bíblia, Hinário, Sábado, Domingo, Quarta e Louvor Jovem**, nessa ordem (quem já usa o programa ganha a aba Bíblia na frente, sem perder nada). O uso normal é limpo; toque em **⚙ Configurações** para entrar no modo edição (criar/renomear/excluir abas e álbuns, importar conteúdo) e de novo para concluir.
- **Álbuns dentro da aba** — estilo Louvor JA: numa aba como *Louvor Jovem*, crie cartões de álbuns (ex.: Adoradores 1, 2, 5) importando a playlist como álbum ou criando um álbum vazio; toque no cartão para ver as músicas. Itens soltos continuam existindo ao lado dos álbuns.
- **Busca global** — campo no topo procura em todas as abas e álbuns (nome, álbum ou número do hino), mostrando de onde veio cada resultado.
- **Compartilhar configuração** — em ⚙ Configurações, *Exportar minhas abas* gera um arquivo `adorador-config.json` (abas, álbuns e links, sem login/senha) para mandar para outra igreja; *Importar configuração* lê o arquivo e substitui as abas atuais, com confirmação.
- **Projeção automática** — clicou num hino (operador ou celular) sem a projeção aberta, ela abre sozinha e já toca. Se o player embutido não tocar, a projeção mostra o motivo e abre o vídeo pela página do YouTube (plano B).
- **Importar playlist do YouTube** — cole o link da playlist (ex.: hinário completo) e clique em *Importar playlist*. Entram todos os vídeos, com capa; busque pelo nome ou número do hino. Ao *Importar como álbum*, o nome da playlist já vem preenchido como sugestão — é só confirmar ou trocar.
- **Organização da lista** — seletor perto da busca: automático (hinário ordena pelo número do hino; Provai e Vede, pela data no título), por número, alfabética, ordem da playlist ou **por data** (ex.: “27 de maio”). A escolha fica lembrada, vale na aba, dentro do álbum e no celular — e mudar no celular vale no PC também.
- **Telas de espera** — tela de boas-vindas e outras telas (avisos, oferta, ceia…) para projetar entre os momentos do culto, com título/texto editáveis e **imagem ou vídeo de fundo** escolhidos do computador (o arquivo é copiado para a pasta do programa). Criar/editar em ⚙ Configurações, no painel *Telas de espera*; projetar pelo operador ou pelo celular. Na configuração exportada vão título/texto das telas; a imagem/vídeo de fundo fica no PC de origem.
- **Vídeo avulso e texto** — adicione um vídeo por link ou um versículo/aviso em texto grande.
- **Projeção** — botão *Abrir projeção*: abre em tela cheia no segundo monitor/projetor, só com o vídeo. O som sai pelo PC.
- **Operador separado** — play/pause, voltar/avançar 10s, próximo/anterior, volume, tela preta e boas-vindas, sem menus na projeção. O próximo item fica pré-carregado.
- **Fila de reprodução** — com algo tocando, clicar num item pergunta *Tocar agora* ou *Tocar em seguida*. A fila aceita vários itens (e álbuns inteiros, pelo menu **⋯** do cartão), fica visível no operador e no celular, dá para tirar item da fila, pular para o próximo e limpar. Quando o atual termina, o próximo da fila entra sozinho — ex.: acaba o Provai e Vede e já entra o hino da oferta.
- **Atualizar álbum** — o álbum guarda o link da playlist de origem; *Atualizar álbum* (menu ⋯ ou modo edição) soma só os vídeos novos da playlist, sem duplicar. No modo edição também dá para limpar um álbum inteiro ou os itens soltos de uma aba de uma vez.
- **Bíblia no telão** — é a **primeira aba**: escolha tradução, livro, capítulo e versículo(s) e projete com fundo bonito e referência; avance versículo a versículo ou projete vários de uma vez. **Só traduções livres de direitos**: Bíblia Livre (2018, linguagem atual) e Almeida 1911 (clássica), ambas de **domínio público** — fonte dos textos: repositório público [Projeto-Euaggelion/biblia.data](https://github.com/Projeto-Euaggelion/biblia.data), que marca as duas como domínio público. O texto de cada livro baixa na primeira vez que ele é aberto e fica guardado no PC (cache), para usar sem internet depois. Nenhuma tradução com direitos autorais (ARA, ARC, ACF, NVI etc.) vem no programa.
- **Controle pelo celular** — com celular e PC na mesma rede Wi-Fi, escaneie o QR Code da tela do operador; dá para trocar de aba, abrir álbuns, buscar em tudo, enfileirar itens (⏭), ver a fila e controlar volume/mudo pelo celular. Editar abas e álbuns continua no computador. Com algo tocando, tocar numa música no celular pergunta *Tocar agora* ou *Tocar em seguida*, igual ao PC.
- **Fila recolhível e reordenável** — a fila fica recolhida atrás do botão *⏭ Fila* (com a contagem) no PC e no celular; abrindo, dá para arrastar os itens para mudar a ordem no PC e usar as setas ↑/↓ no celular.
- **Abas arrastáveis** — arraste uma aba para mudar a ordem (a aba Bíblia fica fixa na frente).
- **Arquivo deste PC** — em ⚙ Configurações, *📁 Arquivo deste PC* adiciona música/filme do computador a uma aba/álbum (vários de uma vez); o arquivo é copiado para a pasta do programa, toca na projeção com fila/volume/mudo e também pelo celular. Na configuração exportada, arquivo local **não viaja** (o programa avisa quantos ficaram de fora).
- **Pasta deste PC como álbum** — em ⚙ Configurações, *🗂️ Pasta deste PC como álbum* escolhe uma pasta de músicas/filmes: ela vira um álbum que lista os arquivos **sem copiar nada**, e as **subpastas viram sub-álbuns**. Adicionou ou apagou arquivo na pasta, o programa reflete ao reabrir a aba, pelo *Atualizar pasta* no menu ⋯ do álbum, ou sozinho para o celular. Excluir o álbum não apaga arquivo nenhum da pasta. Álbum de pasta não viaja na configuração exportada (é uma pasta deste PC; o programa avisa).
- **Continuar de onde parei** — dentro do álbum aberto (interruptor bem visível, também no menu ⋯ e no celular), o interruptor *⏯ Continuar de onde parei* (desligado por padrão) faz o programa lembrar a posição de cada item daquele álbum e retomar dali — bom para álbum de filmes, não para os álbuns do culto. Perto do fim, o item recomeça do início.
- **Barra de progresso** — no celular e no operador, mostra posição/duração do filme ou vídeo e arrastar vai direto ao ponto.
- **Serviços de streaming** — painel *📺 Serviços de streaming*: adicione Netflix, YouTube, Disney+, Prime Video, **HBO Max**, Globoplay ou outro endereço. Ao abrir, você escolhe: **no navegador** (recomendado para Prime Video/HBO Max: abre em tela cheia na TV no Chrome/Edge/Brave do PC — dá para escolher qual em Configurações — que tem a proteção Widevine licenciada e o vídeo toca; pelo celular dá para fechar o serviço, pause e volume são no próprio navegador) ou **dentro do programa** (login salvo neste PC, celular espelha a tela e toca na foto para escolher o filme, volume/pause/setas controlam). **Aviso honesto:** dentro do programa, Netflix/Disney+/HBO Max podem recusar o vídeo (Widevine sem licença completa aqui) — nesse caso abra no navegador. Não há contorno de DRM: quem toca é o seu navegador, com a sua conta.
- **Fechar a projeção pelo celular** — botão *Fechar projeção* no topo e no menu **Controle** do celular (e no PC); abrir de novo mostra as boas-vindas. Quando a fila acaba, a projeção volta sozinha para a tela de boas-vindas com a imagem escolhida, e trocar de item encerra o anterior de vez.
- **Temas** — **Moderna escura**, **Moderna clara** e **Minimalista**, no menu lateral do PC e no menu Controle do celular; trocar num lugar vale no outro e fica salvo.
- **Celular reorganizado** — busca completa no topo, controle grande do que está tocando e navegação inferior **Início/Buscar/Fila/Controle** (o Controle guarda fechar projeção, boas-vindas, tela preta, fila, streaming, temas, configurações e atualizações). No PC: menu lateral de abas, busca global no topo e barra de reprodução embaixo.
- **Backup automático e atalhos** — ao abrir, uma cópia datada das abas/ajustes vai para a pasta `backups` dos dados do programa (10 mais recentes). Atalhos no operador: Espaço = play/pause, ←/→ = ±10s, Shift+←/→ = anterior/próximo, B = boas-vindas, P = tela preta, F = fechar/abrir projeção, Q = fila (não funcionam digitando numa busca).
- **YouTube dentro do programa** — painel *▶️ YouTube dentro do programa*: navegue no YouTube logado na conta do programa, ache o vídeo ou a playlist e mande direto para a aba/álbum escolhido (playlist vira álbum com o nome sugerido), sem copiar link.
- **YouTube Premium** — botão *Entrar no YouTube (Premium)* na tela do operador: o login é feito numa janela do próprio programa e fica salvo naquele PC; com Premium, a projeção toca sem anúncios. *Sair da conta* desconecta.
- **Bloqueio de anúncios** — interruptor na tela do operador (ligado por padrão), com listas tipo Brave/uBlock. Ajuda bastante, mas não garante tirar todos os anúncios do YouTube; se algum vídeo não tocar, desligue e tente de novo.

> Dica: se a internet cair, o YouTube para — tenha um plano B para os hinos principais.

## Desenvolvimento

```bash
npm install
npm test        # sintaxe + servidor local do controle
npm start       # roda o app (Electron)
npm run dist    # gera o instalador Windows (requer Windows; no GitHub, o Actions faz isso)
```

Estrutura:

- `src/main.js` — janelas do operador/projeção, dados locais em JSON, comandos
- `src/operator.*` — tela do operador
- `src/projection.*` — tela de projeção (YouTube IFrame API + pré-carregamento)
- `src/remote.*` + `src/lib/remote-server.js` — controle pelo celular na rede local (QR Code)
- `src/lib/youtube.js` — importação de playlists seguindo continuações até o fim
- `.github/workflows/build-windows.yml` — compila o instalador `.EXE` em runner Windows e publica em Actions/Releases

## Licença

MIT — projeto aberto, feito para servir às igrejas.
