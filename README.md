# Sistema do Bazar de Móveis

Sistema de vendas que funciona **sem internet**, só com a rede local de um roteador.
Um notebook vira a central; vendedores usam o próprio celular pelo navegador e os caixas usam notebooks.

O que ele resolve:

- **Nenhum móvel é vendido duas vezes.** Quando o vendedor digita o número da etiqueta, o móvel fica
  reservado no nome dele na hora. Se outro vendedor tentar, aparece "Já reservado por Ana (pedido #12)".
- **Sem fichas de papel.** Nome, telefone e endereço de entrega ficam no sistema.
- **Controle do caixa.** Cada pagamento é registrado como dinheiro, Pix, cartão, **pagamento na entrega** ou
  **pagar depois** (pode dividir), com cálculo de troco e foto opcional do comprovante Pix.
- **Romaneio de entrega** em A4, separado por localidade (Pinho, Caucaia, Caninana…), com a lista do que carregar no caminhão.
  O lugar é descoberto pelo endereço, mesmo escrito de jeitos diferentes; se um cliente sair no lugar errado,
  escreva o lugar certo no **bairro** em *Corrigir dados*, no caixa (a lista de lugares fica em `public/js/localidades.js`).
  Ele sai sozinho quando o caminhão é carregado na tela **Entregas**. Para uma lista
  avulsa, use *Imprimir a lista de quem está esperando*, no fim dessa tela: só os clientes marcados saem no papel.
- **Carrada do caminhão**: registra quais móveis saíram e com qual entregador, e na volta dá baixa em
  todos de uma vez (veja *Depois do bazar*). Cliente com mais de um móvel pode receber em viagens diferentes:
  o romaneio mostra quantos móveis levar e o que já foi entregue antes.
- **Ficha para pregar no móvel**: meia folha A4 por móvel (duas por folha, é só recortar), com o número
  da etiqueta bem grande, nome, telefone e endereço. O número do pedido sai pequeno, na faixa de aviso,
  para ninguém confundir e colar no móvel errado. Os avisos têm cor: **vermelho** = não pago (ou a cobrar
  na entrega), **azul** = cliente com mais de um móvel (com o nome e o código dos outros), **preto** =
  venda única. Imprima em cores. Sai pelo botão
  *Imprimir ficha para o móvel* no caixa (pedido pago) ou por *Imprimir ficha* na tela *Entregas*.
  Se parte do pedido já foi entregue, só saem as fichas do que falta.
- **Ficha em branco para preencher à caneta** e colar no móvel (6 por folha A4): botão *Imprimir fichas em branco*
  em *Admin → Móveis e etiquetas*.

## Como ligar

1. Ligue o roteador e conecte o notebook central no Wi-Fi dele.
2. Dê dois cliques em **`iniciar.bat`**. Uma janela preta abre mostrando os endereços. **Não feche essa janela.**
3. Na primeira vez, o Windows pergunta se libera o Node.js no firewall: marque **Redes privadas** e permita.
4. O navegador abre sozinho em `http://localhost:3000` (se não abrir, digite esse endereço). Entre como **Admin**, PIN **1234**. Troque o PIN em *Equipe, cidades e tipos*.

Para os celulares, abra *Configurações → Acesso dos celulares* e imprima a página com os QR codes
(Wi-Fi e endereço do sistema). Cole na entrada do galpão.

> Dica: no roteador, reserve um IP fixo para o notebook central (DHCP estático). Assim o endereço
> impresso no QR code não muda de um dia para o outro.

### Roteador do bazar (Huawei WS5200)

- Wi-Fi **BAZAR**, sem internet. Painel do roteador em `http://192.168.2.1` (a senha de login é a
  que foi criada na configuração).
- O notebook central vai **no cabo**, numa porta LAN (não na porta WAN/internet, a do globo). No cabo
  ele recebe sempre o IP fixo `192.168.2.2`, então o sistema fica em **`http://192.168.2.2:3000`**.
- A página de QR codes esconde os adaptadores virtuais (WSL, Hyper-V, VirtualBox). Se o notebook
  também estiver em outro Wi-Fi com internet, aparece um segundo endereço: imprima só o do `192.168.2.2`.

## Treinamento da equipe

Para a equipe aprender e testar à vontade existe uma **central de treinamento**, com equipe, clientes
e estoque de mentira. Ela usa outro banco (pasta `treinamento\`) e outra porta (**3100**): nada feito
nela chega ao `data\bazar.db` do dia do bazar.

1. Dê dois cliques em **`treinamento.bat`**. A janela é **amarela** (a da central de verdade é preta).
   Ela pode ficar ligada junto com a central de verdade.
2. No notebook, abra `http://localhost:3100`. Nos celulares, use o mesmo endereço da central de
   verdade trocando o final `:3000` por **`:3100`** (ex.: `http://192.168.2.2:3100`). A página
   *Configurações → Acesso dos celulares* **do treino** já imprime os QR codes com a porta 3100.
3. Entre com qualquer nome. PINs do treino: vendedores (Ana, Bruno, Carla, Diego, Elisa) **1111**,
   caixas (Caixa 1, Caixa 2) **2222**, Admin **1234**.

Como reconhecer: todas as telas do treino ficam **laranja** com a faixa "MODO TREINAMENTO" no alto,
o nome do evento começa com "TREINAMENTO" e o comprovante sai com "TREINO - SEM VALOR".

O que já vem pronto para praticar:

- 140 etiquetas: 120 móveis de 19 tipos com preço (sofás, camas, guarda-roupas…) e **20 sem cadastro**
  (do 121 ao 140) para treinar o *Completar agora*.
- 12 vendas pagas (dinheiro com troco, Pix, cartão, pagamento dividido, na entrega e 2 de **pagar depois**), 3 já entregues,
  para o painel, o ranking, o fechamento do caixa e o romaneio terem o que mostrar.
- 3 pedidos **esperando no caixa**, 1 **expirado** (para treinar o *Reativar*) e 1 cancelado.

Para zerar e começar outra turma: *Admin → Configurações → Recomeçar treinamento*. Apaga tudo o que
foi feito no treino e volta ao cenário acima (o banco do bazar não é tocado).

O treino **imprime na térmica MTP-II** da central, igual ao bazar (o cupom sai com
"TREINO - SEM VALOR"), e **não faz backup no pendrive**. Para treinar sem gastar bobina, apague o
nome da impressora em *Configurações* da central de treino: o comprovante passa a abrir no
navegador do caixa.

## Antes do bazar

1. **Equipe, cidades e tipos:** cadastre vendedores, caixas (cada um com PIN), as cidades atendidas na entrega e os tipos de móvel que faltarem (também dá para criar um tipo na hora, pela opção "+ Novo tipo…" no cadastro do móvel).
2. **Cadastrar móvel** (aba *Móveis e etiquetas*): escolha que móvel é, o preço e quantos iguais, e toque em
   *Cadastrar*. O número da etiqueta é criado sozinho e aparece grande na tela.
   **Imprimir etiquetas:** as dos móveis novos já ficam na lista ao lado; toque em *Imprimir* (A4, 24 por folha).
   Para imprimir outra de novo, digite o número dela (ex.: 12 ou 12 a 20). A lista fica no aparelho em que você cadastrou.
   Para **mudar o preço, corrigir ou apagar**, toque no móvel em *Móveis cadastrados*.
3. **Se preferir colar as etiquetas antes:** em *Mais opções → Etiquetas em branco*, crie quantas quiser, imprima e
   cole. Depois toque em *Completar agora*, no aviso amarelo: ele abre uma etiqueta por vez, já com o tipo e o preço da
   anterior. Em *Mais opções* também dá para mudar o preço de vários números de uma vez.
4. **Conferência do galpão:** para ver se o cadastro bate com o que tem no galpão, entre como Admin
   no celular e toque em **Conferir** (no alto da tela). Ande pelo galpão digitando o número de cada
   etiqueta que achar: aparece o tipo e o preço cadastrados para você conferir (*Corrigir* se estiver
   errado). Se a etiqueta estiver sem cadastro, você cadastra ali mesmo. Se o número já tinha sido
   achado, o celular avisa (pode ser dois móveis com o mesmo número) e também deixa mudar o preço. Móvel sem etiqueta: *Achei um móvel
   sem etiqueta* cria um número novo para escrever numa etiqueta. Só entra na conta o que está **à venda**:
   vendidos e reservados não precisam ser conferidos. No fim, a lista **Faltam achar** mostra o que ninguém
   achou: toque em *Não achei* em cada um, ou em *Terminei* para marcar todos de uma vez. O móvel **não
   achado** sai da venda e da previsão do painel, mas guarda tipo e preço: se aparecer, digite o número
   na conferência (ou toque em *Achei*) e ele volta a ficar à venda. Dá para conferir com vários celulares
   ao mesmo tempo, e também no meio do bazar. Para conferir outra vez, use *Recomeçar do zero*: zera só os
   achados, não os cadastros.
5. Em *Configurações*, informe a pasta do pendrive para backup (ex.: `E:\backup-bazar`).
6. No *Painel*, a **Previsão de faturamento** mostra quanto entra se todos os móveis cadastrados forem
   vendidos pelo preço da etiqueta (e quanto disso já foi vendido). Etiquetas sem cadastro e móveis não achados
   na conferência não entram na conta.

## No dia

- **Vendedor:** digita o número → *Reservar* → *Continuar* → dados do cliente → *Finalizar*.
  Fala para o cliente: "vai no caixa e diz o número 47".
- **Caixa:** digita 47 → escolhe a forma de pagamento → *Confirmar*. O comprovante sai sozinho na térmica MTP-II.
- **Ranking:** na aba *Ranking* do celular, cada vendedor vê a classificação ao vivo (valor vendido e móveis),
  em que lugar está e quanto falta para alcançar o próximo. Só conta venda já paga no caixa; se o vendedor
  subir de posição, aparece um aviso na tela mesmo que ele esteja em outra aba.
- **Chamar vendedor:** se surgir uma dúvida que só o vendedor responde, o caixa aperta
  *📣 Chamar vendedor ao caixa* e escolhe quem (bolinha verde = está com o sistema aberto agora), ou,
  com o pedido aberto, *📣 Chamar Ana* ao lado do nome do vendedor. No celular do vendedor aparece um aviso
  em tela cheia, com vibração e som, dizendo qual caixa chamou e o pedido. Ele toca em *Estou indo* e o
  caixa vê "Ana está vindo". Sem internet não há notificação com o celular bloqueado: o aviso aparece
  assim que o vendedor desbloquear e abrir o sistema (o chamado espera até 10 minutos).
  O som e a vibração só funcionam depois que o vendedor tocou na tela uma vez desde que abriu a página.
- A reserva vale **20 minutos** (configurável). Se o cliente demorar na fila e expirar, o caixa clica em
  *Reativar*: o sistema reserva de novo o que ainda estiver livre.
- Pedido pago por engano: o administrador abre o pedido no caixa e clica em *Reabrir venda para corrigir*.
  Ele volta para *Aguardando* com os móveis reservados; depois de corrigir, confirme o pagamento de novo.
- **Pagamento na entrega:** o cliente paga ao entregador quando recebe o móvel. O caixa lança o valor no
  campo *Na entrega* (pode juntar com uma parte em Pix, por exemplo). O romaneio mostra em destaque
  **COBRAR DO CLIENTE NA ENTREGA** com o valor, e o comprovante do cliente avisa quanto ele vai pagar.
- **Pagar depois:** para quem já deixou o móvel separado e vai pagar mais tarde (ex.: o guarda-roupa de
  6 portas do Ronaldo). O vendedor faz a venda normal e o caixa lança o valor no campo *Pagar depois*
  (ou *Tudo para pagar depois*; pode juntar com um sinal em Pix ou dinheiro). Os móveis ficam **vendidos no
  nome do cliente** e ninguém mais consegue reservar. O comprovante sai com **FALTA PAGAR** e o valor.
  Quando o cliente voltar, o caixa acha o pedido no filtro **Pagar depois** (ou pelo número, nome ou telefone),
  digita quanto ele está pagando e clica em *Confirmar recebimento*. Se pagar só uma parte, o resto vai no
  campo *Continua para depois*. O valor recebido entra no fechamento de quem recebeu, na hora em que recebeu.
  O romaneio e a tela *Entregas* avisam quando o cliente ainda não pagou.
- **Histórico** (menu de cima, para caixa e administrador): todas as vendas, da mais nova para a mais antiga. Dá para
  filtrar pelo pagamento (dinheiro, Pix, cartão, pago na entrega ou **não pagas**) e pela entrega, juntando os dois.
  Venda dividida aparece em cada forma usada, e o total mostra só a parte daquela forma. Toque na venda para abrir no caixa.
  Pedidos cancelados e expirados não entram.
- **Fechamento:** aba *Fechamento do caixa* mostra dinheiro / Pix / cartão / na entrega / depois de cada caixa.
  Os valores "na entrega" e "depois" não estão na gaveta: são o que os entregadores vão cobrar e o que os
  clientes ainda vão pagar no caixa. Em *Conferir a gaveta*, toque no nome do caixa para ver cada venda em
  dinheiro e cada sangria que formam o valor.

### Impressora de cupom (térmica MTP-II, bobina 57x40)

A térmica fica ligada no **notebook central** (pelo USB ou pelo Bluetooth) e o comprovante de todos os caixas sai nela,
direto, sem janela de impressão (a central manda o cupom em comandos ESC/POS). O cupom sai sem
acentos ("Moveis", "Joao") porque a MTP-II não tem todos: o "ó", por exemplo, some com as letras
seguintes. Ele também é compacto (letra normal, linhas juntas) para gastar pouco papel.

- No Windows ela aparece como a impressora **MTP-II** (driver "Generic / Text Only", porta USB).
  Se for montar num notebook novo: ligue a impressora no USB e rode no PowerShell
  `Add-PrinterDriver "Generic / Text Only"` e depois
  `Add-Printer -Name MTP-II -DriverName "Generic / Text Only" -PortName USB002`
  (troque `USB002` pela porta que aparece em `Get-PrinterPort`).
- **Pelo Bluetooth (sem cabo):** ligue a impressora, vá em *Configurações do Windows → Bluetooth e
  dispositivos → Adicionar dispositivo → Bluetooth* e escolha a MTP-II (se pedir PIN, é `0000` ou `1234`).
  O Windows cria uma porta COM para ela; para ver qual, rode no PowerShell
  `Get-CimInstance Win32_PnPEntity | ? Name -match 'Bluetooth.*\(COM' | select Name`
  (ou *Mais configurações de Bluetooth → Portas COM*, a de **Saída** da MTP-II). Em *Configurações →
  Impressora de cupom* escreva essa porta (ex.: **COM5**) no lugar de MTP-II. A impressora precisa ficar
  a poucos metros do notebook central.
- Em *Configurações → Impressora de cupom* fica o nome **MTP-II** (ou a porta COM do Bluetooth); o botão *Imprimir teste* confere se
  está tudo certo. Com o campo vazio, o comprovante volta a sair pelo navegador de cada caixa (aí, para
  não aparecer a janela de impressão, abra o Chrome com `--kiosk-printing` e deixe a térmica como padrão).
- Se a impressora estiver desligada, sem papel ou com o cabo solto, o caixa vê o aviso na tela; o
  cupom fica na fila do Windows e sai sozinho quando ela voltar. Pelo Bluetooth não há fila: se ela
  estiver desligada ou longe, o caixa vê o aviso e é só mandar imprimir de novo.

### Impressora normal (folha A4)

Romaneio, fichas, etiquetas e relatórios podem sair na impressora comum ligada na **central**, pedidos de
qualquer computador (o outro admin e os caixas não precisam instalar a impressora).

- Em *Admin → Configurações → Impressora normal (folha A4)*, escolha a impressora na lista e salve.
- O botão *Imprimir* passa a mandar direto para ela. Para salvar em PDF ou usar outra impressora, use
  *Imprimir neste computador / PDF*.
- Cada pedido leva uns 10 segundos para começar a sair. Com "Nenhuma" escolhida, volta a abrir a janela de
  impressão do navegador de cada computador.

## Depois do bazar

A tela **Entregas** (menu de cima, só para o administrador) tem três passos:

1. **Carregar caminhão:** digite o número do móvel e aperte Enter, ou toque em *Pôr no caminhão*. A pesquisa
   também aceita número do pedido (`#10`), nome e endereço, e mostra logo abaixo quem mais espera entrega no mesmo
   bairro e na mesma cidade. Cada móvel tem uma
   caixinha: **desmarque o que não subiu**, e ele fica esperando a próxima viagem (digitando o número do móvel, só
   aquele entra). Escolha o entregador e clique em *Caminhão saiu*: a folha do romaneio já abre
   para imprimir. A carga fica guardada no aparelho se a página for fechada no meio.
2. **Na rua:** quando o caminhão voltar, confira com a folha, desmarque só o móvel que não foi entregue e clique em
   *Caminhão voltou*. Todos os outros ficam como entregues de uma vez, e a tela diz quanto receber do
   entregador. *Mudar carga* põe ou tira cliente, troca o entregador ou cancela a saída.
3. **Entregues:** quem levou o quê e quando. Se a baixa foi errada, *Não recebeu* devolve aquele móvel para a lista.

O pedido só conta como entregue quando o último móvel chega. No **pagamento na entrega**, o entregador cobra
o valor todo na **primeira viagem** do pedido; nas outras a folha avisa *Não cobrar*.

Cliente que veio buscar: *Já recebeu*, embaixo do nome dele em *Carregar caminhão*.

- *Painel → Relatório de vendas (PDF)* abre o relatório em A4 para entregar ao dono do bazar: total vendido,
  formas de pagamento, fechamento de cada caixa, desempenho de cada vendedor, vendas por tipo, a lista de
  pedidos e os móveis que sobraram. Clique em *Salvar PDF / Imprimir* e escolha **Salvar como PDF** em *Destino*.
- *Painel → Planilha de vendas (Excel)* exporta tudo.

## Segurança dos dados

- O banco fica em `data\bazar.db`. A cada 3 minutos com mudanças é feito um backup em `data\backups`
  e, se configurado, no pendrive (junto com as fotos dos comprovantes).
- Se o notebook desligar, basta ligar de novo e rodar o `iniciar.bat`: nada se perde.
- Se a central parar por um erro inesperado, o `iniciar.bat` liga ela de novo sozinho em 3 segundos e os
  celulares se reconectam. O erro fica anotado em `data\erros.log` para ver depois.
- Clicar dentro da janela preta não congela mais a central (o `iniciar.bat` desliga o modo "Selecionar" do Windows nela).
- Errar o PIN 5 vezes seguidas no mesmo aparelho faz esperar 30 segundos antes de tentar de novo.
- Para passar a central para outro computador, veja *Levar a central para outro computador*, abaixo.
- Para restaurar um backup: feche a central, copie o arquivo de backup por cima de `data\bazar.db`
  e apague `bazar.db-wal` e `bazar.db-shm` se existirem.

## Levar a central para outro computador

1. Espete um pendrive na central (precisa de uns 150 MB livres) e abra *Configurações → Levar a central para outro computador*.
2. Informe a letra do pendrive (ex.: `E:\`) e clique em *Copiar a central*. Vai tudo: vendas, móveis, equipe e PINs,
   configurações, fotos dos comprovantes, backups, o programa e o Node.js. A cópia do banco é conferida no fim.
3. No outro computador, copie a pasta `central-bazar_...` do pendrive para *Documentos* e abra o **`iniciar.bat`**
   dela. Não precisa instalar nada nem ter internet.
4. Confira o endereço (imprima de novo os QR codes se ele mudou, ou passe o IP fixo para o computador novo no
   roteador), a impressora de cupom e a letra do pendrive de backup.

Com *Desligar esta central* marcado, a central antiga para na hora da cópia, para nenhuma venda ficar para trás, e não
liga mais enquanto existir o arquivo `data\MUDOU-DE-COMPUTADOR.txt`. Nunca use as duas ao mesmo tempo: as vendas se
separam e o mesmo móvel pode ser vendido duas vezes. O treino não vai junto; ele é criado de novo no outro computador.

## Para quem for mexer no código

- Node.js 22.13+ (usa o SQLite embutido `node:sqlite`). Única dependência: `qrcode`.
- `npm start` liga a central; `npm test` roda os testes (inclui dois vendedores disputando o mesmo móvel).
- `node server.js --porta 3200 --dados C:\outra\pasta` para testar sem mexer nos dados reais.
- `node server.js --treinamento` liga a central de treino (`src/treinamento.js`): pasta `treinamento\`,
  porta 3100, dados de exemplo criados na primeira vez e cookie de login próprio (`sid_treino`). Ela se
  recusa a abrir a pasta `data\`.
- `src/clone.js` copia a central para outro computador. Arquivo novo na raiz do projeto que a central use para ligar
  precisa entrar na lista `SISTEMA` dele.
- Código: `src/vendas.js` (reserva, pagamento, expiração), `src/catalogo.js` (móveis e cadastros),
  `src/carradas.js` (caminhão de entrega),
  `src/app.js` (rotas HTTP), `public/` (telas).
