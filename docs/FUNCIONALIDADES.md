# Funcionalidades e arquitetura

## Visão geral

```
Navegador ──HTTPS──▶ Next.js (web)
                       │  rotas /api: autenticação, lotes, upload, decisões, histórico
                       ├──▶ PostgreSQL (empresas, lotes, arquivos, etiquetas, jobs, auditoria)
                       ├──▶ S3 / disco (PDFs enviados, miniaturas, PDFs gerados)
                       └──▶ Redis (fila BullMQ)
                                 │
                                 ▼
                       Worker (processo separado, escalável)
                         • análise de cada PDF enviado
                         • geração do PDF unificado
                         • limpeza por retenção a cada 15 min
```

O servidor web nunca processa PDFs pesados: ele grava o arquivo e coloca um job na fila. A interface acompanha o progresso consultando a API, então o usuário pode navegar pela plataforma enquanto o lote é processado.

## Fluxo

1. **Nova unificação** — o usuário arrasta vários PDFs (de marketplaces diferentes). O lote é criado no primeiro envio; cada arquivo sobe em paralelo (3 por vez) com barra de progresso.
2. **Validação no upload** — extensão/tipo, assinatura `%PDF-`, tamanho e quantidade de arquivos do plano, espaço de armazenamento.
3. **Análise (worker)** — para cada página: tamanho exibido, rotação, texto, marketplace, nº do pedido, rastreio, área com conteúdo, impressão digital visual e miniatura. PDFs protegidos só com senha de proprietário ou danificados são normalizados pelo `qpdf`; arquivos corrompidos ou que não são PDF recebem mensagem de erro clara e não entram no lote.
4. **Revisão** — tabela de arquivos (nome, origem, tamanho, páginas, status, remover, reprocessar) e grade de etiquetas com miniatura, marketplace, pedido, tamanho e duplicidades.
5. **Organização** — ordenar por marketplace, nome do arquivo, data de importação, nº do pedido, **SKU**, **Descrição**, ordem de upload ou arrastar e soltar (mouse, toque ou teclado). A ordem é gravada no servidor.
6. **Impressão** — formato, etiquetas por folha (A4), tamanho real ou ajuste ao espaço, margem, giro automático, recorte de margens brancas, linhas de corte, separação por marketplace e páginas separadoras. O painel mostra quantas etiquetas e páginas o PDF terá.
7. **Gerar PDF unificado** — se houver duplicidades sem decisão, a geração pede confirmação. O worker monta o PDF, **reabre e valida** (nº e tamanho das páginas), grava, confere o tamanho gravado e só então libera o download.
8. **Resultado** — resumo (etiquetas, páginas, arquivos, descartadas, tempo, tamanho, por marketplace, avisos de redução), visualizar e baixar por link temporário.
9. **Histórico** — a operação fica registrada com filtros por data, marketplace, nome e status.

## Preservação de qualidade

- As páginas de origem são incorporadas como Form XObjects (`pdf-lib` → `embedPage`): textos, códigos de barras e QR Codes continuam **vetoriais**; nada é rasterizado. Imagens embutidas mantêm a resolução original.
- **Tamanho real por padrão**: a etiqueta é colocada a 100% e só é reduzida se não couber. Abaixo de 80% o sistema avisa qual etiqueta foi reduzida.
- **Giro automático** só acontece quando melhora o aproveitamento (ex.: etiqueta em paisagem numa página 10×15 em retrato).
- A rotação original da página (`/Rotate`) é respeitada.
- **Recorte de margens** usa a área com conteúdo detectada na análise (útil para etiquetas Shopee/ML que vêm em A4) e só é aplicado quando há margem branca relevante.
- No formato **Original** as páginas são copiadas integralmente.

Validação feita no desenvolvimento: as saídas nos seis formatos foram renderizadas a 203 dpi (resolução de impressora térmica) e todos os códigos de barras de teste foram lidos, inclusive etiquetas reduzidas a 66% e etiquetas que eram imagem.

## Detecção de marketplace e identificadores

`src/lib/marketplaces/index.ts` contém o registro. Cada marketplace tem padrões de texto, de nome de arquivo, de nº de pedido e de rastreio. O texto da etiqueta pesa mais que o nome do arquivo; páginas sem texto (etiquetas que são imagem) herdam o marketplace predominante do arquivo ou o indicado no nome do arquivo.

**Adicionar um marketplace:** inclua um item em `MARKETPLACES` com `id`, `name`, `color` e os padrões. Nada mais precisa mudar — filtros, gráficos e badges usam o registro.

Os padrões de pedido foram escritos a partir dos formatos públicos conhecidos de cada plataforma. Vale conferir com etiquetas reais da sua operação e ajustar as expressões se algum campo não for reconhecido (a unificação funciona mesmo sem o nº do pedido).

## SKU

O SKU impresso na etiqueta é lido na análise e aparece no cartão de cada etiqueta. Em tabelas com cabeçalho "SKU" (como a DANFE simplificada), a coluna é lida pela posição do texto e as linhas quebradas são remontadas. Sem tabela, o sistema procura "SKU: …" no texto. Quando há vários itens, os SKUs aparecem separados por " | " e o primeiro é usado na ordenação. A ordenação ignora acentos e espaços, e as etiquetas sem SKU ficam no fim.

## Descrição

A descrição do produto (coluna "Descrição"/"Produto" da tabela, ou "Produto: …" no texto) também é lida na análise e aparece no cartão. A ordenação **Descrição** deixa todas as etiquetas com o mesmo produto em sequência (ignorando acentos, maiúsculas e espaços); empates são resolvidos pelo SKU e depois pela ordem de upload. Etiquetas sem descrição ficam no fim.

Uma ressalva: quando uma palavra ocupa a linha inteira da coluna, não dá para saber se a quebra foi no meio da palavra ou entre palavras. Por isso a exibição pode mostrar, por exemplo, "CALCINHASORTIDA" em vez de "CALCINHA SORTIDA". A ordenação não é afetada.

## Impressão em massa (máquina de embalar)

Aba própria (`/massa`) para imprimir em sequência os pedidos **idênticos**: um único item, mesmo produto, mesma variação (tamanho/cor) e mesma quantidade.

- Na análise, cada etiqueta tem a tabela de itens lida (SKU, Descrição, Variação e QTD). A quantidade destacada pela UpSeller entre parênteses ("（2）") é reconhecida.
- **Lote** = produto + variação + quantidade. O código da loja no fim do SKU (MAX, MARI, DETHALIE, SHOPDE, MALINE, ALLTH — lista em `src/lib/lots.ts`) é ignorado, então o mesmo produto de lojas diferentes cai no mesmo lote. Acentos, espaços e quebras de linha também não separam lotes.
- Pedidos com mais de um produto (ou sem a tabela) ficam no grupo **Embalar manualmente**.
- Cada lote é um cartão com o total de pedidos, a miniatura, a variação, a quantidade e as lojas; filtros por busca, situação (a imprimir / impressos) e tamanho mínimo do lote.
- O PDF sai em 10 × 15 cm, sempre em pé e sem recorte (igual à etiqueta da UpSeller), do maior lote para o menor, com uma **folha de início de lote** opcional (total em destaque, produto, SKU, variação, quantidade por pedido e lojas).
- Cada impressão guarda os lotes escolhidos: o cartão mostra quando o lote já foi impresso. DANFE repetida continua bloqueada como no unificador.

### Máquina × unificado

Há duas formas de contar, escolhidas na tela: **por variação** (cada variação precisa ter mais de N pedidos) ou **total do produto** (a soma de todas as variações do produto precisa passar de N; aí todas as variações dele vão para a máquina). As variações ou produtos com **mais de N pedidos** (padrão 30, ajustável na tela e guardado no navegador) aparecem na lista "Para a máquina de embalar", lote por lote com folha de início. Todo o restante — variações com até N pedidos e pedidos com itens diferentes — sai em **"Unificar o restante"**: um único PDF, sem folhas de início, na ordem escolhida (SKU, descrição ou ordem de envio), com a etiqueta e o DANFE/declaração de cada pedido juntos (`lotLayout: "FLAT"`).

## Painel

Expedição do dia (etiquetas lidas e impressas, DANFE repetidas barradas), números do período, gráfico diário, produtos que mais saem (por lote), pedidos por loja e últimos PDFs.

**Máquina de embalar:** pedidos e lotes ainda a imprimir nas impressões em massa dos últimos 7 dias, pedidos e lotes impressos hoje, os próximos lotes da fila (maiores primeiro) e o andamento de cada impressão em massa aberta.

**UpSeller:** a conexão (`src/lib/upseller.ts`, variáveis `UPSELLER_CLIENT_ID`, `UPSELLER_API_TOKEN`, `UPSELLER_MCP_TOKEN`) fica disponível para usos futuros (ex.: estoque por SKU nos lotes); o Painel não mostra dados financeiros.

## Duplicidades

| Tipo | Como é detectado |
| --- | --- |
| Arquivo repetido | mesmo SHA-256 de outro arquivo do lote |
| Etiqueta idêntica | mesma impressão digital visual da página renderizada |
| Mesma remessa | mesma chave de acesso de DANFE, mesmo código de rastreio, ou mesmo nº de pedido no mesmo marketplace |
| Já impressa antes | a DANFE (mesma chave de acesso) já saiu em qualquer PDF gerado pela empresa, sem limite de tempo; demais remessas, nos últimos 60 dias |

**Chave da DANFE:** a chave de acesso de 44 dígitos (validada pelo dígito verificador) identifica a nota e tem prioridade sobre o rastreio. As chaves impressas ficam registradas à parte, então o controle continua valendo mesmo depois que a política de retenção apaga os lotes antigos. O cartão mostra quando e em qual lote a DANFE foi impressa. Ao clicar em gerar, o histórico é conferido de novo, pegando impressões feitas em outros lotes depois da análise.

A primeira ocorrência (ordem de upload) é a original. Nada é removido automaticamente: cada duplicidade fica pendente até o usuário escolher **Manter** ou **Remover** (individualmente ou em lote). Se tentar gerar com pendências, o sistema pede confirmação. O PDF gerado registra quantas etiquetas foram mantidas e descartadas.

Páginas em branco são sinalizadas mas não entram na comparação visual.

## Sem planos nem cotas

Todas as contas têm acesso a tudo, sem limite de etiquetas, páginas, armazenamento ou usuários. Ficam apenas limites técnicos, que protegem o servidor (`src/lib/plans.ts`): até **20 PDFs por unificação** e **100 MB por arquivo**.

Lotes grandes (ex.: 20 arquivos × 300 páginas = 6.000 etiquetas) são montados em blocos de 240 etiquetas. Cada bloco é validado e gravado em disco, e no fim os blocos são juntados com o qpdf. A memória fica abaixo de 1 GB e o tempo fica entre 20 s e 1,5 min, conforme a ordem das etiquetas. O PDF final é enviado ao armazenamento por streaming.

## Equipe

Proprietário, administradores e operadores. Administradores convidam por e-mail (o link também aparece na tela para compartilhar), removem membros e alteram configurações. Todos os dados são da empresa: membros veem o mesmo histórico.

## Segurança e LGPD

- **Isolamento**: toda consulta filtra pela empresa da sessão; chaves de armazenamento são `org/<id>/…` e conferidas antes de gerar links. O teste `npm run smoke` confirma que outra empresa recebe 404.
- **Sessões** com token aleatório em cookie httpOnly/SameSite; no banco fica só o hash. Troca de senha encerra as outras sessões.
- **Senhas** com bcrypt (custo 12); respostas idênticas para e-mail existente ou não; limite de tentativas por IP e por e-mail (Redis).
- **CSRF**: escrita na API exige mesma origem, além do SameSite.
- **Downloads** por links assinados e temporários (padrão 5 min) — pré-assinados do S3 ou HMAC no armazenamento local.
- **Cabeçalhos**: CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy.
- **Criptografia em repouso** no S3 (SSE-AES256) quando usado com a AWS.
- **Retenção configurável**: PDFs enviados, miniaturas e PDFs gerados são apagados automaticamente após o prazo; opção de apagar os PDFs de origem logo após gerar.
- **Minimização**: o banco guarda apenas nº de pedido, rastreio e chave da DANFE (para duplicidades) — não guarda nomes nem endereços dos destinatários.
- **Auditoria**: login, geração, download, visualização, exclusões e mudanças de configuração ficam em `AuditLog` (sem conteúdo das etiquetas).
- **Eliminação**: o proprietário pode excluir a empresa com todos os arquivos e dados (tela Conta).

## Resiliência

- Jobs com novas tentativas automáticas (análise: 3; geração: 2) e backoff exponencial.
- Estado do lote fica no banco: uma falha não perde arquivos, ordem nem decisões; o lote volta para "pronto" e pode ser gerado de novo.
- Saída incompleta nunca é publicada: se algo falhar após gravar, o arquivo é apagado.
- Gravação atômica no disco local; verificação de tamanho após gravar no S3.
- Jobs presos há mais de 2 horas (ex.: worker reiniciado) são encerrados com mensagem.
- Worker encerra com elegância (SIGTERM aguarda os jobs em andamento).

## Limitações conhecidas e próximos passos

- Uma página de PDF é tratada como uma etiqueta. PDFs que trazem várias etiquetas na mesma página (ex.: A4 com 4 etiquetas) são unificados como estão; dividir automaticamente essas páginas é uma evolução natural (a área de conteúdo já é detectada na análise).
- O upload passa pelo servidor web (simples e seguro). Para arquivos muito grandes, a evolução é upload direto ao S3 com URL pré-assinada.
- Cobrança dos planos não está integrada.
- Integração direta com APIs dos marketplaces (baixar etiquetas automaticamente) não faz parte desta versão.
