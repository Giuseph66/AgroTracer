/**
 * Termo de uso e privacidade. Cada frase descreve o que o sistema faz hoje:
 * mudou a coleta ou o prazo, muda aqui, no app (`privacy_screen.dart`), a versão
 * nos dois e o Doc 13.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { send } from '../lib/api';
import { date } from '../lib/format';
import { useList } from '../lib/queries';
import { inSupport } from '../lib/support';
import { useAuth } from '../lib/auth';
import { Button, Card, messageOf, Notice, PageHead } from '../ui/kit';

const VERSION = '2026-12-23';

const SECTIONS: { title: string; lines: string[] }[] = [
  {
    title: 'O que fica guardado do celular',
    lines: [
      'O tipo do aparelho e um número desta instalação do aplicativo.',
      'A versão do aplicativo.',
      'Quando cada pessoa entrou, se foi com código ou com senha, e o último sinal.',
      'O endereço de rede (IP) por onde o celular falou com o sistema.',
      'No próprio celular ficam os registros ainda não enviados.',
    ],
  },
  {
    title: 'A posição do motorista',
    lines: [
      'Só durante uma viagem, e só depois que o motorista permite no celular.',
      'Na viagem ligada, a posição segue mesmo com o aplicativo fechado. Um aviso fica na tela do celular, com o botão "Parar de mandar".',
      'A fazenda pode desligar o rastreio nos ajustes.',
      'Um aviso de viagem pode levar junto o lugar onde foi feito.',
    ],
  },
  {
    title: 'O que você registra',
    lines: [
      'O que foi anotado sobre o gado, com o seu nome, o dia, a hora e o aparelho.',
      'Fotos, notas e documentos que forem anexados.',
      'Registro não se apaga. Erro se conserta com outro registro, e o antigo continua guardado.',
    ],
  },
  {
    title: 'Seu cadastro',
    lines: [
      'Nome, telefone, e-mail, papel e fazendas em que trabalha.',
      'Do motorista, também a categoria e a validade da CNH e o RNTRC.',
      'A senha é guardada embaralhada: ninguém consegue ler.',
    ],
  },
  {
    title: 'Para que serve',
    lines: [
      'Saber quem fez cada registro e provar a origem do gado.',
      'Bloquear um celular perdido e perceber entrada estranha.',
      'Acompanhar a viagem do gado.',
    ],
  },
  {
    title: 'Quem vê',
    lines: [
      'As pessoas da sua fazenda, cada uma até onde o papel dela deixa.',
      'O endereço de rede, só quem administra a conta.',
      'A posição, quem é da fazenda de onde o gado saiu e o próprio motorista.',
      'O suporte do sistema, só quando a fazenda permite. Ele não vê o endereço de rede.',
      'A comprovação em blockchain guarda só um código do registro, sem nome, telefone ou posição.',
      'Os mapas vêm do OpenStreetMap e da Esri. Ao abrir um mapa, eles recebem o seu endereço de rede e a região olhada.',
      'O aplicativo pode baixar as letras da tela do Google.',
    ],
  },
  {
    title: 'Por quanto tempo',
    lines: [
      'Posição da viagem: apagada 90 dias depois que a viagem termina.',
      'Endereço de rede: apagado 90 dias depois do último uso.',
      'Registros, entradas, "Quem mexeu" e cadastro: hoje não são apagados sozinhos.',
    ],
  },
  {
    title: 'O que o aplicativo não usa',
    lines: ['Não usa o microfone, a câmera nem a sua lista de contatos.'],
  },
  {
    title: 'Para corrigir, pedir cópia ou pedir para apagar',
    lines: [
      'Fale com quem administra a sua fazenda.',
      'Nome e telefone são corrigidos em Pessoas. A cópia dos dados é baixada em Ajustes, por quem administra.',
      'Alguns registros precisam ficar guardados mesmo depois de um pedido, por serem a história do gado.',
    ],
  },
];

export function PrivacyPage() {
  const { user } = useAuth();
  const client = useQueryClient();
  const accepted = useList<{ version: string; acceptedAt: string } | null>(['terms'], '/me/terms');
  const accept = useMutation({
    mutationFn: () => send('POST', '/me/terms', { version: VERSION, acceptedAt: new Date().toISOString() }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['terms'] }),
  });
  const done = accepted.data?.version === VERSION;

  return (
    <>
      <PageHead title="Termo de uso e privacidade">
        O celular e o que você faz no sistema ficam registrados. Aqui diz o quê, para quê e por quanto tempo.
      </PageHead>
      <div className="stack" style={{ maxWidth: 760 }}>
        {SECTIONS.map((section) => (
          <Card key={section.title} title={section.title}>
            <ul style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 6 }}>
              {section.lines.map((line) => <li key={line}>{line}</li>)}
            </ul>
          </Card>
        ))}
        <p className="soft small">Versão de {date(VERSION)}. Este texto ainda vai passar pela revisão de um advogado.</p>
        {accept.error && <Notice tone="warn">{messageOf(accept.error)}</Notice>}
        {done ? <Notice tone="ok">Você marcou que leu em {date(accepted.data!.acceptedAt)}.</Notice>
          : accepted.data !== undefined && !inSupport(user) && (
            <div className="row"><Button variant="primary" busy={accept.isPending} onClick={() => accept.mutate()}>Li e entendi</Button></div>
          )}
      </div>
    </>
  );
}
