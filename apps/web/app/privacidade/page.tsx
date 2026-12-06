import Link from "next/link";
import { AuthShell } from "../../components/auth/AuthShell";

export const metadata = { title: "Política de Privacidade — Orion Jurídico" };

/** RASCUNHO técnico: o texto jurídico definitivo e a base legal precisam de revisão do responsável jurídico (LGPD). */
export default function PrivacidadePage() {
  return (
    <AuthShell title="Política de Privacidade" wide>
      <p role="note" style={{ margin: 0, fontSize: 13 }}>
        <strong>Rascunho para revisão jurídica.</strong> Descreve o tratamento de dados efetivamente previsto no cadastro; não substitui o texto definitivo aprovado pelo controlador.
      </p>
      <section style={{ display: "grid", gap: 10, fontSize: 14, lineHeight: 1.6 }}>
        <h2 style={{ fontSize: 16, margin: 0 }}>Quais dados tratamos no cadastro</h2>
        <p>E-mail, senha (guardada apenas em formato irreversível), número e UF da OAB, e o nome associado à inscrição quando encontrado em fonte pública, sempre com a origem informada.</p>
        <h2 style={{ fontSize: 16, margin: 0 }}>Busca de publicações e informações processuais públicas</h2>
        <p>
          Após o cadastro e a verificação da titularidade, o Orion Jurídico busca automaticamente publicações e informações processuais públicas associadas à sua OAB para identificar processos e facilitar o seu
          acompanhamento. Essa busca não depende de um consentimento separado: tem por base legal o tratamento de dados pessoais de acesso público e a execução do serviço contratado (LGPD, art. 7º, incisos V e IX e
          §§ 3º e 4º, a confirmar pela revisão jurídica). Processos em segredo de justiça só têm os metadados públicos da publicação oficial tratados.
        </p>
        <h2 style={{ fontSize: 16, margin: 0 }}>A declaração de titularidade</h2>
        <p>Registramos a data e a versão do texto que você declarou. A declaração e o e-mail confirmado não comprovam, sozinhos, a titularidade da inscrição: o acompanhamento só é ativado após verificação independente, com trilha de auditoria.</p>
        <h2 style={{ fontSize: 16, margin: 0 }}>Seus direitos</h2>
        <p>Você pode solicitar confirmação, acesso, correção e eliminação dos seus dados, nos termos do art. 18 da LGPD. Prazos de retenção e eliminação definitiva dependem de decisão do controlador e serão publicados aqui.</p>
        <h2 style={{ fontSize: 16, margin: 0 }}>Segurança</h2>
        <p>Sessões revogáveis, tokens de uso único, isolamento entre escritórios, limitação de tentativas e registro de auditoria das ações críticas.</p>
      </section>
      <Link href="/cadastro" style={{ fontSize: 13 }}>
        Voltar ao cadastro
      </Link>
    </AuthShell>
  );
}
