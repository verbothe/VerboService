// Edge Function "gerir-usuarios": só administradores ativos podem chamar.
// Ações: criar (e-mail, senha, papel) e senha (user_id, senha).
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const srv = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const quem = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await quem.auth.getUser();
    if (!user) return json(401, { erro: "Sessão inválida. Entre de novo." });

    const adm = createClient(url, srv);
    const { data: p } = await adm.from("perfis").select("papel,ativo").eq("user_id", user.id).maybeSingle();
    if (!p || p.papel !== "admin" || p.ativo === false) return json(403, { erro: "Só administradores podem fazer isso." });

    const b = await req.json();

    if (b.acao === "criar") {
      const email = String(b.email ?? "").trim().toLowerCase();
      const senha = String(b.senha ?? "");
      const papel = b.papel === "admin" ? "admin" : "operador";
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json(400, { erro: "E-mail inválido." });
      if (senha.length < 6) return json(400, { erro: "A senha precisa de pelo menos 6 caracteres." });
      const { data, error } = await adm.auth.admin.createUser({ email, password: senha, email_confirm: true });
      if (error || !data.user) {
        const m = error?.message ?? "Erro ao criar.";
        return json(400, { erro: /already|registered|exists/i.test(m) ? "Já existe um usuário com esse e-mail." : m });
      }
      const { error: e2 } = await adm.from("perfis").upsert(
        { user_id: data.user.id, email, papel, ativo: true },
        { onConflict: "user_id" },
      );
      if (e2) return json(500, { erro: "Usuário criado, mas não foi possível definir a função: " + e2.message });
      return json(200, { ok: true, user_id: data.user.id });
    }

    if (b.acao === "senha") {
      const id = String(b.user_id ?? "");
      const senha = String(b.senha ?? "");
      if (!id) return json(400, { erro: "Usuário não informado." });
      if (senha.length < 6) return json(400, { erro: "A senha precisa de pelo menos 6 caracteres." });
      const { error } = await adm.auth.admin.updateUserById(id, { password: senha });
      if (error) return json(400, { erro: error.message });
      return json(200, { ok: true });
    }

    if (b.acao === "recusar") {
      const id = String(b.user_id ?? "");
      if (!id) return json(400, { erro: "Usuário não informado." });
      const { data: alvo } = await adm.from("perfis").select("pendente").eq("user_id", id).maybeSingle();
      if (!alvo || alvo.pendente !== true) return json(400, { erro: "Só é possível recusar pedidos pendentes." });
      await adm.from("perfis").delete().eq("user_id", id);
      const { error } = await adm.auth.admin.deleteUser(id);
      if (error) return json(400, { erro: error.message });
      return json(200, { ok: true });
    }

    return json(400, { erro: "Ação desconhecida." });
  } catch (e) {
    return json(500, { erro: String((e as Error).message ?? e) });
  }
});
