// Edge Function "solicitar-acesso" (pública, sem login): registra um pedido de acesso.
// Cria o usuário já BLOQUEADO e pendente. O administrador aprova na tela Usuários.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, "Content-Type": "application/json" } });
const LIMITE_PENDENTES = 30;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = await req.json();
    if (b.site) return json(200, { ok: true }); // isca anti-robô: campo escondido preenchido
    const nome = String(b.nome ?? "").trim().replace(/\s+/g, " ");
    const funcao = String(b.funcao ?? "").trim().replace(/\s+/g, " ");
    const email = String(b.email ?? "").trim().toLowerCase();
    const senha = String(b.senha ?? "");
    if (nome.length < 2 || nome.length > 80) return json(400, { erro: "Digite seu nome completo." });
    if (funcao.length < 2 || funcao.length > 80) return json(400, { erro: "Informe sua função no departamento." });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 120) return json(400, { erro: "Digite um e-mail válido." });
    if (senha.length < 8 || senha.length > 72) return json(400, { erro: "A senha precisa de 8 a 72 caracteres." });

    const adm = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const { count } = await adm.from("perfis").select("user_id", { count: "exact", head: true }).eq("pendente", true);
    if ((count ?? 0) >= LIMITE_PENDENTES) return json(429, { erro: "Há muitos pedidos aguardando. Fale com um administrador." });

    const { data, error } = await adm.auth.admin.createUser({
      email, password: senha, email_confirm: true, user_metadata: { nome },
    });
    if (error || !data.user) {
      const m = error?.message ?? "Erro ao enviar.";
      return json(400, { erro: /already|registered|exists/i.test(m) ? "Este e-mail já tem cadastro. Entre ou use \"Esqueci a senha\"." : "Não foi possível enviar o pedido." });
    }
    const { error: e2 } = await adm.from("perfis").upsert(
      { user_id: data.user.id, email, papel: "operador", ativo: false, pendente: true, nome, funcao },
      { onConflict: "user_id" },
    );
    if (e2) {
      await adm.auth.admin.deleteUser(data.user.id);
      return json(500, { erro: "Não foi possível registrar o pedido." });
    }
    return json(200, { ok: true });
  } catch (_e) {
    return json(500, { erro: "Não foi possível enviar o pedido." });
  }
});
