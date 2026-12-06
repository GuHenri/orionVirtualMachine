package br.ceub.orionjuridico;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DatePickerDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Orion Jurídico: duas áreas em uma barra inferior.
 *
 * <p><b>Sistema</b>: o site do Orion ({@link SistemaWeb}), com a conta Orion. <b>Lembretes</b>: anotações de Prazo Fatal
 * informadas pelo usuário, com login Google (RF019/RF020), guardadas apenas no aparelho. Os lembretes não calculam
 * prazos (Dias Úteis Forenses do CPC), não acessam o PJe e não realizam Tomada de Ciência.
 */
public class MainActivity extends Activity {

    /** Número de processo no padrão CNJ restrito ao TJDFT (justiça estadual = 8, tribunal = 07). */
    private static final Pattern CNJ_TJDFT = Pattern.compile("\\d{7}-\\d{2}\\.\\d{4}\\.8\\.07\\.\\d{4}");

    private static final String PREFS = "orion_prefs";
    private static final String KEY_LEMBRETES = "lembretes";
    private static final String KEY_NOME = "sessao_nome";
    private static final String KEY_EMAIL = "sessao_email";
    private static final String KEY_AREA = "area";
    private static final String AREA_SISTEMA = "sistema";
    private static final String AREA_LEMBRETES = "lembretes";
    private static final String ESTADO_WEB = "web";
    private static final int ABA_INICIO = 0;
    private static final int ABA_NOVO = 1;
    private static final int ABA_SOBRE = 2;

    private final SimpleDateFormat isoFormat = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
    private final SimpleDateFormat brFormat = new SimpleDateFormat("dd/MM/yyyy", new Locale("pt", "BR"));

    private LinearLayout content;
    private LinearLayout abas;
    private LinearLayout lembretesArea;
    private LinearLayout barra;
    private FrameLayout palco;
    private SistemaWeb sistema;
    private SharedPreferences prefs;
    private Tema tema;
    private String base;
    private Bundle estadoWeb;
    private String area;
    private int abaAtual = ABA_INICIO;
    private OnBackInvokedCallback voltarRegistrado;

    private static final class Lembrete {
        final String processo;
        final String descricao;
        final String prazoFatalIso;

        Lembrete(String processo, String descricao, String prazoFatalIso) {
            this.processo = processo;
            this.descricao = descricao;
            this.prazoFatalIso = prazoFatalIso;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        isoFormat.setLenient(false);
        tema = new Tema(this);
        base = Enderecos.base(BuildConfig.WEB_URL, BuildConfig.DEBUG);
        estadoWeb = savedInstanceState == null ? null : savedInstanceState.getBundle(ESTADO_WEB);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Tema.SOFT);

        palco = new FrameLayout(this);
        palco.setBackgroundColor(Tema.BG);
        root.addView(palco, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        lembretesArea = new LinearLayout(this);
        lembretesArea.setOrientation(LinearLayout.VERTICAL);
        abas = new LinearLayout(this);
        abas.setOrientation(LinearLayout.HORIZONTAL);
        abas.setBackgroundColor(Tema.SOFT);
        abas.setPadding(tema.dp(8), tema.dp(8), tema.dp(8), tema.dp(8));
        lembretesArea.addView(abas);
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(tema.dp(16), tema.dp(16), tema.dp(16), tema.dp(24));
        scroll.addView(content, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        lembretesArea.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        palco.addView(lembretesArea);

        barra = new LinearLayout(this);
        barra.setOrientation(LinearLayout.HORIZONTAL);
        barra.setBackgroundColor(Tema.SOFT);
        barra.setPadding(tema.dp(8), tema.dp(6), tema.dp(8), tema.dp(6));
        root.addView(barra);

        ajustarBordas(root);
        setContentView(root);
        if (tratarRedirecionamento(getIntent())) return;
        String salva = prefs.getString(KEY_AREA, AREA_SISTEMA);
        abrirArea(base == null && savedInstanceState == null && !prefs.contains(KEY_AREA) ? AREA_LEMBRETES : salva);
    }

    /** Mantém o conteúdo fora das barras do sistema e do teclado; com o teclado aberto a barra inferior sai do caminho. */
    private void ajustarBordas(View root) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            root.setFitsSystemWindows(true);
            return;
        }
        // O próprio app trata as bordas em todas as versões (no Android 15+ isso já é o padrão).
        getWindow().setDecorFitsSystemWindows(false);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
            v.setPadding(i.left, i.top, i.right, i.bottom);
            barra.setVisibility(insets.isVisible(WindowInsets.Type.ime()) ? View.GONE : View.VISIBLE);
            return WindowInsets.CONSUMED;
        });
    }

    private void abrirArea(String nova) {
        area = AREA_LEMBRETES.equals(nova) ? AREA_LEMBRETES : AREA_SISTEMA;
        prefs.edit().putString(KEY_AREA, area).apply();
        boolean noSistema = AREA_SISTEMA.equals(area);
        if (noSistema && sistema == null) {
            sistema = new SistemaWeb(this, tema, base, estadoWeb, this::atualizarVoltar);
            palco.addView(sistema.view());
        }
        if (sistema != null) sistema.view().setVisibility(noSistema ? View.VISIBLE : View.GONE);
        lembretesArea.setVisibility(noSistema ? View.GONE : View.VISIBLE);
        desenharBarra();
        if (!noSistema) {
            if (prefs.getString(KEY_EMAIL, null) == null) showLogin();
            else showInicio();
        }
        atualizarVoltar();
    }

    private void desenharBarra() {
        barra.removeAllViews();
        barra.addView(itemBarra("Sistema", R.drawable.ic_sistema, AREA_SISTEMA), new LinearLayout.LayoutParams(0, tema.dp(56), 1f));
        barra.addView(itemBarra("Lembretes", R.drawable.ic_lembretes, AREA_LEMBRETES), new LinearLayout.LayoutParams(0, tema.dp(56), 1f));
    }

    private View itemBarra(String rotulo, int icone, final String destino) {
        boolean ativa = destino.equals(area);
        Button b = tema.aba(rotulo, ativa, v -> {
            if (!destino.equals(area)) abrirArea(destino);
        });
        b.setTextSize(12);
        Drawable d = getDrawable(icone).mutate();
        d.setTint(ativa ? Tema.ACC : Tema.MUT);
        d.setBounds(0, 0, tema.dp(22), tema.dp(22));
        b.setCompoundDrawables(null, d, null, null);
        b.setPadding(0, tema.dp(6), 0, tema.dp(4));
        return b;
    }

    private void desenharAbas(int ativa) {
        abaAtual = ativa;
        abas.setVisibility(View.VISIBLE);
        abas.removeAllViews();
        abas.addView(tema.aba("Início", ativa == ABA_INICIO, v -> showInicio()), abaParams());
        abas.addView(tema.aba("Novo lembrete", ativa == ABA_NOVO, v -> showNovo()), abaParams());
        abas.addView(tema.aba("Sobre", ativa == ABA_SOBRE, v -> showSobre()), abaParams());
        atualizarVoltar();
    }

    private LinearLayout.LayoutParams abaParams() {
        return new LinearLayout.LayoutParams(0, tema.dp(48), 1f);
    }

    // ---------------------------------------------------------------- Ciclo de vida e botão voltar

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (sistema != null) {
            Bundle web = new Bundle();
            sistema.salvar(web);
            outState.putBundle(ESTADO_WEB, web);
        } else if (estadoWeb != null) {
            outState.putBundle(ESTADO_WEB, estadoWeb);
        }
    }

    @Override
    protected void onPause() {
        if (sistema != null) sistema.pausar();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (sistema != null) sistema.retomar();
    }

    @Override
    protected void onDestroy() {
        if (sistema != null) sistema.destruir();
        super.onDestroy();
    }

    private boolean haParaOndeVoltar() {
        if (AREA_SISTEMA.equals(area)) return sistema != null && sistema.podeVoltar();
        return abas.getVisibility() == View.VISIBLE && abaAtual != ABA_INICIO;
    }

    private void voltar() {
        if (AREA_SISTEMA.equals(area)) sistema.voltar();
        else showInicio();
    }

    /** Android 13+: só intercepta o voltar quando há tela anterior; senão o sistema fecha o app normalmente. */
    private void atualizarVoltar() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        boolean precisa = haParaOndeVoltar();
        if (precisa && voltarRegistrado == null) {
            voltarRegistrado = this::voltar;
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, voltarRegistrado);
        } else if (!precisa && voltarRegistrado != null) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(voltarRegistrado);
            voltarRegistrado = null;
        }
    }

    /** Só para Android 12 ou anterior; do 13 em diante vale o registro em OnBackInvokedDispatcher. */
    @Override
    @SuppressWarnings("deprecation")
    @android.annotation.SuppressLint("GestureBackNavigation")
    public void onBackPressed() {
        if (haParaOndeVoltar()) voltar();
        else super.onBackPressed();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        tratarRedirecionamento(intent);
    }

    /** Conclui o login Google quando o app é reaberto pelo esquema de redirecionamento. */
    private boolean tratarRedirecionamento(Intent intent) {
        if (!GoogleAuth.ehRedirecionamento(intent)) return false;
        // Consome o intent: evita reprocessar o código OAuth em rotação de tela ou recriação da Activity.
        setIntent(new Intent());
        area = AREA_LEMBRETES;
        prefs.edit().putString(KEY_AREA, area).apply();
        if (sistema != null) sistema.view().setVisibility(View.GONE);
        lembretesArea.setVisibility(View.VISIBLE);
        desenharBarra();
        showCarregando("Concluindo login...");
        new Thread(() -> {
            try {
                final GoogleAuth.Perfil perfil = GoogleAuth.concluir(intent, prefs);
                prefs.edit().putString(KEY_NOME, perfil.nome).putString(KEY_EMAIL, perfil.email).apply();
                runOnUiThread(this::showInicio);
            } catch (IOException e) {
                runOnUiThread(() -> {
                    Toast.makeText(this, "Não foi possível entrar: " + e.getMessage(), Toast.LENGTH_LONG).show();
                    showLogin();
                });
            }
        }).start();
        return true;
    }

    // ---------------------------------------------------------------- Telas

    private void showCarregando(String texto) {
        abas.setVisibility(View.GONE);
        content.removeAllViews();
        content.addView(spacer(48));
        content.addView(tema.corpo(texto));
        atualizarVoltar();
    }

    private void showLogin() {
        abas.setVisibility(View.GONE);
        content.removeAllViews();
        content.addView(spacer(24));
        content.addView(tema.titulo("Entrar"));
        content.addView(tema.corpo("Acesse com sua conta Google para acompanhar seus lembretes de Prazo Fatal."));
        content.addView(spacer(16));
        if (GoogleAuth.configurado()) {
            content.addView(tema.botaoPrimario("Entrar com Google", v -> GoogleAuth.iniciar(this, prefs)));
        } else {
            content.addView(tema.corpo("Login Google indisponível nesta compilação (Client ID não configurado)."));
        }
        content.addView(spacer(16));
        content.addView(tema.apagado("Para os lembretes usamos apenas seu nome e e-mail. Os lembretes não saem deste aparelho."));
        atualizarVoltar();
    }

    private void sair() {
        prefs.edit().remove(KEY_NOME).remove(KEY_EMAIL).apply();
        if (sistema == null) sistema = criarSistemaOculto();
        sistema.limpar();
        showLogin();
    }

    private SistemaWeb criarSistemaOculto() {
        SistemaWeb s = new SistemaWeb(this, tema, base, null, this::atualizarVoltar);
        s.view().setVisibility(View.GONE);
        palco.addView(s.view());
        return s;
    }

    private void showInicio() {
        desenharAbas(ABA_INICIO);
        content.removeAllViews();
        String nome = prefs.getString(KEY_NOME, "");
        content.addView(tema.titulo(nome.isEmpty() ? "Início" : "Olá, " + primeiroNome(nome)));
        content.addView(tema.apagado("Seus lembretes de Prazo Fatal. Ficam somente neste aparelho."));

        List<Lembrete> lembretes = carregar();
        content.addView(spacer(12));
        content.addView(resumo(lembretes));
        content.addView(spacer(16));
        content.addView(tema.secao(lembretes.isEmpty() ? "Nenhum lembrete registrado" : "Próximos Prazos Fatais (" + lembretes.size() + ")"));

        for (final Lembrete l : lembretes) {
            content.addView(card(l));
        }
        if (lembretes.isEmpty()) {
            content.addView(tema.corpo("Toque em \"Novo lembrete\" para registrar o primeiro."));
        }
    }

    private void showNovo() {
        showNovo(null);
    }

    /** @param editando lembrete existente a alterar, ou null para criar um novo. */
    private void showNovo(final Lembrete editando) {
        if (prefs.getString(KEY_EMAIL, null) == null) {
            showLogin();
            return;
        }
        desenharAbas(ABA_NOVO);
        content.removeAllViews();
        content.addView(tema.titulo(editando == null ? "Novo lembrete de prazo" : "Editar lembrete"));
        content.addView(tema.apagado("Informe o número do processo no padrão CNJ do TJDFT, uma descrição da Publicação Judicial e a data do Prazo Fatal."));

        content.addView(tema.rotulo("Número do processo (CNJ)"));
        final EditText processo = tema.campo("0712345-67.2026.8.07.0001", InputType.TYPE_CLASS_TEXT);
        if (editando != null) processo.setText(editando.processo);
        content.addView(processo);

        content.addView(tema.rotulo("Descrição da Publicação Judicial"));
        final EditText descricao = tema.campo("Ex.: Intimação para contestar", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        if (editando != null) descricao.setText(editando.descricao);
        content.addView(descricao);

        content.addView(tema.rotulo("Data do Prazo Fatal"));
        final Button data = tema.botaoSecundario("Selecionar data", null);
        final String[] escolhida = new String[1];
        if (editando != null) {
            escolhida[0] = editando.prazoFatalIso;
            data.setText(formatarData(editando.prazoFatalIso));
        }
        data.setOnClickListener(v -> {
            Calendar c = Calendar.getInstance();
            new DatePickerDialog(this, (picker, y, m, d) -> {
                Calendar sel = Calendar.getInstance();
                sel.set(y, m, d, 0, 0, 0);
                escolhida[0] = isoFormat.format(sel.getTime());
                data.setText(brFormat.format(sel.getTime()));
            }, c.get(Calendar.YEAR), c.get(Calendar.MONTH), c.get(Calendar.DAY_OF_MONTH)).show();
        });
        content.addView(data);

        content.addView(spacer(16));
        content.addView(tema.botaoPrimario("Salvar lembrete", v -> {
            String p = processo.getText().toString().trim();
            String d = descricao.getText().toString().trim();
            if (!CNJ_TJDFT.matcher(p).matches()) {
                processo.setError("Use o padrão CNJ do TJDFT: 0000000-00.0000.8.07.0000");
                processo.requestFocus();
                return;
            }
            if (d.isEmpty()) {
                descricao.setError("Informe uma descrição");
                descricao.requestFocus();
                return;
            }
            if (escolhida[0] == null) {
                Toast.makeText(this, "Selecione a data do Prazo Fatal", Toast.LENGTH_SHORT).show();
                return;
            }
            List<Lembrete> lista = carregar();
            if (editando != null) remover(lista, editando);
            lista.add(new Lembrete(p, d, escolhida[0]));
            salvar(lista);
            Toast.makeText(this, "Lembrete salvo", Toast.LENGTH_SHORT).show();
            showInicio();
        }));
    }

    private void showSobre() {
        desenharAbas(ABA_SOBRE);
        content.removeAllViews();
        content.addView(tema.titulo("Sobre"));
        content.addView(tema.corpo("Orion Jurídico é uma plataforma jurídica cognitiva para escritórios de advocacia, com foco inicial no TJDFT. Aplicativo desenvolvido no Projeto Integrador IV do CEUB."));
        content.addView(spacer(12));
        content.addView(tema.secao("Área Sistema"));
        content.addView(tema.corpo("• Abre o sistema Orion com a sua conta Orion; precisa de internet.\n• Os dados ali informados são enviados ao servidor do Orion e seguem a política de privacidade do sistema."));
        content.addView(spacer(12));
        content.addView(tema.secao("Área Lembretes"));
        content.addView(tema.corpo("• Registra lembretes de Prazo Fatal informados por você.\n• Valida o número do processo no padrão CNJ do TJDFT.\n• Identifica a sessão com a conta Google (apenas nome e e-mail).\n• Os lembretes não são enviados a nenhum servidor e são apagados ao desinstalar o app."));
        content.addView(spacer(12));
        content.addView(tema.apagado("O app não acessa o PJe nem realiza Tomada de Ciência. Lembretes e sugestões não substituem a conferência do prazo pelo advogado responsável."));
        content.addView(spacer(8));
        content.addView(tema.apagado("Versão " + versionName()));
        String email = prefs.getString(KEY_EMAIL, null);
        if (email != null) {
            content.addView(spacer(16));
            content.addView(tema.apagado("Conectado como " + email));
            content.addView(tema.botaoPrimario("Sair", v -> sair()));
        }
    }

    // ---------------------------------------------------------------- Resumo (espelha o Mission Control)

    /** Dias entre hoje e a data informada; apenas compara datas, não calcula prazo processual. */
    private int diasAte(String iso) {
        try {
            Date alvo = isoFormat.parse(iso);
            Calendar hoje = Calendar.getInstance();
            hoje.set(Calendar.HOUR_OF_DAY, 0);
            hoje.set(Calendar.MINUTE, 0);
            hoje.set(Calendar.SECOND, 0);
            hoje.set(Calendar.MILLISECOND, 0);
            return (int) Math.round((alvo.getTime() - hoje.getTimeInMillis()) / 86400000.0);
        } catch (ParseException | NullPointerException e) {
            return Integer.MAX_VALUE;
        }
    }

    private View resumo(List<Lembrete> lembretes) {
        int vencidos = 0;
        int proximos = 0;
        for (Lembrete l : lembretes) {
            int d = diasAte(l.prazoFatalIso);
            if (d < 0) vencidos++;
            else if (d <= 7) proximos++;
        }
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        // Cor só quando há o que tratar, como nos indicadores do site; o rótulo sempre acompanha o número.
        row.addView(contador(vencidos, "Vencidos", Tema.CRIT_BG, Tema.CRIT, Tema.CRIT_INK, vencidos > 0), contadorParams());
        row.addView(contador(proximos, "Próx. 7 dias", Tema.WARN_BG, Tema.WARN, Tema.WARN_INK, proximos > 0), contadorParams());
        row.addView(contador(lembretes.size(), "Total", Tema.SURFACE, Tema.LINE, Tema.INK, false), contadorParams());
        return row;
    }

    private View contador(int valor, String rotulo, int fundo, int borda, int cor, boolean destacar) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(tema.dp(12), tema.dp(10), tema.dp(12), tema.dp(10));
        box.setBackground(tema.caixa(destacar ? fundo : Tema.SURFACE, destacar ? borda : Tema.LINE, 12));
        box.setContentDescription(valor + " " + rotulo);
        box.addView(tema.numero(String.valueOf(valor), destacar ? cor : Tema.INK));
        box.addView(tema.apagado(rotulo));
        return box;
    }

    private LinearLayout.LayoutParams contadorParams() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f);
        lp.setMargins(tema.dp(4), 0, tema.dp(4), 0);
        return lp;
    }

    private void remover(List<Lembrete> lista, Lembrete alvo) {
        for (int i = 0; i < lista.size(); i++) {
            Lembrete x = lista.get(i);
            if (x.processo.equals(alvo.processo) && x.descricao.equals(alvo.descricao) && x.prazoFatalIso.equals(alvo.prazoFatalIso)) {
                lista.remove(i);
                return;
            }
        }
    }

    private String primeiroNome(String nome) {
        int i = nome.indexOf(' ');
        return i > 0 ? nome.substring(0, i) : nome;
    }

    // ---------------------------------------------------------------- Dados

    private List<Lembrete> carregar() {
        List<Lembrete> out = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(prefs.getString(KEY_LEMBRETES, "[]"));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                out.add(new Lembrete(o.getString("processo"), o.getString("descricao"), o.getString("prazoFatal")));
            }
        } catch (JSONException e) {
            // Dados corrompidos: começa vazio em vez de falhar.
            return new ArrayList<>();
        }
        Collections.sort(out, (a, b) -> a.prazoFatalIso.compareTo(b.prazoFatalIso));
        return out;
    }

    private void salvar(List<Lembrete> lista) {
        JSONArray arr = new JSONArray();
        try {
            for (Lembrete l : lista) {
                JSONObject o = new JSONObject();
                o.put("processo", l.processo);
                o.put("descricao", l.descricao);
                o.put("prazoFatal", l.prazoFatalIso);
                arr.put(o);
            }
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        prefs.edit().putString(KEY_LEMBRETES, arr.toString()).apply();
    }

    private String formatarData(String iso) {
        try {
            Date d = isoFormat.parse(iso);
            return d == null ? iso : brFormat.format(d);
        } catch (ParseException e) {
            return iso;
        }
    }

    private String versionName() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "";
        }
    }

    // ---------------------------------------------------------------- UI helpers

    private View card(final Lembrete l) {
        int dias = diasAte(l.prazoFatalIso);
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(tema.cartaoComBarra(dias <= 0 ? Tema.CRIT : dias <= 7 ? Tema.WARN : Tema.LINE));
        card.setPadding(tema.dp(18), tema.dp(12), tema.dp(12), tema.dp(10));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = tema.dp(8);
        card.setLayoutParams(lp);

        String situacao = dias < 0 ? "Vencido" : dias == 0 ? "Vence hoje" : dias <= 7 ? "Vence em " + dias + (dias == 1 ? " dia" : " dias") : "No prazo";
        card.addView(dias <= 0 ? tema.etiqueta(situacao, Tema.CRIT, Color.WHITE, 0)
                : dias <= 7 ? tema.etiqueta(situacao, Tema.WARN_BG, Tema.WARN_INK, Tema.WARN)
                : tema.etiqueta(situacao, Tema.OK_BG, Tema.OK_INK, 0));

        TextView prazo = tema.forte("Prazo Fatal: " + formatarData(l.prazoFatalIso), 16, Tema.INK);
        prazo.setPadding(0, tema.dp(8), 0, 0);
        card.addView(prazo);
        card.addView(tema.forte(l.processo, 14, Tema.INK));
        card.addView(tema.apagado(l.descricao));

        Button editar = tema.botaoSecundario("Editar", v -> showNovo(l));
        editar.setContentDescription("Editar lembrete do processo " + l.processo);
        Button excluir = tema.botaoSecundario("Excluir", v -> new AlertDialog.Builder(this)
                .setTitle("Excluir lembrete?")
                .setMessage("O lembrete do processo " + l.processo + " será removido deste aparelho.")
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Excluir", (dlg, which) -> {
                    List<Lembrete> lista = carregar();
                    remover(lista, l);
                    salvar(lista);
                    showInicio();
                })
                .show());
        excluir.setContentDescription("Excluir lembrete do processo " + l.processo);
        LinearLayout acoes = new LinearLayout(this);
        acoes.setOrientation(LinearLayout.HORIZONTAL);
        acoes.setGravity(Gravity.END);
        acoes.setPadding(0, tema.dp(8), 0, 0);
        acoes.addView(editar);
        LinearLayout.LayoutParams margem = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        margem.leftMargin = tema.dp(8);
        acoes.addView(excluir, margem);
        card.addView(acoes);
        return card;
    }

    private View spacer(int heightDp) {
        View v = new View(this);
        v.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, tema.dp(heightDp)));
        return v;
    }
}
