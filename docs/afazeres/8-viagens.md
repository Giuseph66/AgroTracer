# Viagens

- [ ] Gerar e instalar o APK novo no celular do motorista.
- [ ] Conferir no celular a morte do aplicativo por falta de memória, que não foi reproduzida. Tela apagada, sem internet, arrastar para fora, queda do aplicativo, reabrir e "Desligar rastreio" já passaram.
- [ ] Ajuste do caminho à estrada (map matching): depende de decisão. Opções: servidor próprio (OSRM ou Valhalla com o mapa do Brasil, sem a posição sair de casa, pede máquina com memória e atualização do mapa) ou serviço de fora (Google Roads, Mapbox: pago por uso e a posição do motorista sai para terceiro, o que pede aviso nos termos).
- [ ] Sinal de vida e ocorrências não foram conferidos em aparelho: desligar localização, reiniciar, modo avião, posição falsa.
- [ ] Falta e chegada são em linha reta: rota pela estrada pede um roteirizador próprio (a posição não sai para serviço de fora).
- [ ] A lista de cidades cobre as rotas de MT e GO; rota nova pede cidade em `api/src/tracking/towns.ts`.
