package br.ceub.orionjuridico;

import android.content.Context;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Identidade visual do site no app: mesmas cores do tema {@code navy} de {@code packages/design-system} (o mesmo
 * valor está em {@code res/values/colors.xml}, usado pelo tema do Android) e as mesmas fontes (Inter e Plus Jakarta Sans).
 */
final class Tema {

    static final int BG = Color.parseColor("#FAF8F5");
    static final int SURFACE = Color.parseColor("#FFFFFF");
    static final int SOFT = Color.parseColor("#F1EEE9");
    static final int LINE = Color.parseColor("#141B2236");
    static final int INK = Color.parseColor("#1B2236");
    static final int MUT = Color.parseColor("#6A7183");
    static final int PRI = Color.parseColor("#25345A");
    static final int ACC = Color.parseColor("#3F5FC4");
    static final int TINT = Color.parseColor("#E9EEFB");
    static final int CRIT = Color.parseColor("#B42318");
    static final int CRIT_BG = Color.parseColor("#FEF3F2");
    static final int CRIT_INK = Color.parseColor("#7A271A");
    static final int WARN = Color.parseColor("#B54708");
    static final int WARN_BG = Color.parseColor("#FFFAEB");
    static final int WARN_INK = Color.parseColor("#7A2E0E");
    static final int OK_BG = Color.parseColor("#E2F0ED");
    static final int OK_INK = Color.parseColor("#1F5C45");

    private final Context ctx;
    private final Typeface texto;
    private final Typeface textoForte;
    private final Typeface titulo;

    Tema(Context ctx) {
        this.ctx = ctx;
        texto = fonte("fonts/inter.ttf", 400);
        textoForte = fonte("fonts/inter.ttf", 600);
        titulo = fonte("fonts/jakarta.ttf", 700);
    }

    private Typeface fonte(String arquivo, int peso) {
        return new Typeface.Builder(ctx.getAssets(), arquivo)
                .setFontVariationSettings("'wght' " + peso)
                .setFallback("sans-serif")
                .build();
    }

    int dp(int valor) {
        return Math.round(valor * ctx.getResources().getDisplayMetrics().density);
    }

    GradientDrawable caixa(int cor, int borda, int raio) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(cor);
        g.setCornerRadius(dp(raio));
        if (borda != 0) g.setStroke(dp(1), borda);
        return g;
    }

    /** Cartão com a barra de urgência à esquerda, como nas listas do site. */
    LayerDrawable cartaoComBarra(int barra) {
        LayerDrawable l = new LayerDrawable(new android.graphics.drawable.Drawable[]{caixa(barra, 0, 12), caixa(SURFACE, LINE, 12)});
        l.setLayerInset(1, dp(4), 0, 0, 0);
        return l;
    }

    private TextView texto(String valor, int tamanho, int cor, Typeface fonte) {
        TextView t = new TextView(ctx);
        t.setText(valor);
        t.setTextSize(tamanho);
        t.setTextColor(cor);
        t.setTypeface(fonte);
        return t;
    }

    TextView titulo(String valor) {
        TextView t = texto(valor, 23, INK, titulo);
        t.setPadding(0, 0, 0, dp(8));
        return t;
    }

    TextView secao(String valor) {
        return texto(valor, 16, INK, titulo);
    }

    TextView rotulo(String valor) {
        TextView t = texto(valor, 14, INK, textoForte);
        t.setPadding(0, dp(12), 0, dp(6));
        return t;
    }

    TextView corpo(String valor) {
        TextView t = texto(valor, 15, INK, texto);
        t.setLineSpacing(0f, 1.2f);
        t.setPadding(0, dp(4), 0, dp(4));
        return t;
    }

    TextView apagado(String valor) {
        TextView t = texto(valor, 13, MUT, texto);
        t.setLineSpacing(0f, 1.2f);
        return t;
    }

    TextView forte(String valor, int tamanho, int cor) {
        return texto(valor, tamanho, cor, textoForte);
    }

    TextView numero(String valor, int cor) {
        return texto(valor, 24, cor, titulo);
    }

    TextView etiqueta(String valor, int fundo, int cor, int borda) {
        TextView t = texto(valor, 12, cor, textoForte);
        t.setBackground(caixa(fundo, borda, 999));
        t.setPadding(dp(10), dp(3), dp(10), dp(3));
        t.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return t;
    }

    EditText campo(String dica, int tipo) {
        EditText e = new EditText(ctx);
        e.setHint(dica);
        e.setInputType(tipo);
        e.setSingleLine(true);
        e.setTextSize(15);
        e.setTypeface(texto);
        e.setTextColor(INK);
        e.setHintTextColor(MUT);
        e.setBackground(caixa(SOFT, 0, 10));
        e.setPadding(dp(14), dp(12), dp(14), dp(12));
        e.setMinimumHeight(dp(48));
        e.setContentDescription(dica);
        return e;
    }

    private Button botaoBase(String valor, View.OnClickListener aoTocar) {
        Button b = new Button(ctx);
        b.setText(valor);
        b.setAllCaps(false);
        b.setTextSize(14);
        b.setTypeface(textoForte);
        b.setStateListAnimator(null);
        b.setGravity(Gravity.CENTER);
        b.setPadding(dp(14), 0, dp(14), 0);
        b.setMinHeight(dp(48));
        b.setMinimumHeight(dp(48));
        if (aoTocar != null) b.setOnClickListener(aoTocar);
        return b;
    }

    Button botaoPrimario(String valor, View.OnClickListener aoTocar) {
        Button b = botaoBase(valor, aoTocar);
        b.setTextColor(Color.WHITE);
        b.setBackground(caixa(PRI, 0, 10));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(50));
        lp.topMargin = dp(6);
        b.setLayoutParams(lp);
        return b;
    }

    Button botaoSecundario(String valor, View.OnClickListener aoTocar) {
        Button b = botaoBase(valor, aoTocar);
        b.setTextColor(INK);
        b.setBackground(caixa(SURFACE, Color.parseColor("#291B2236"), 10));
        return b;
    }

    /** Aba do topo da área de lembretes; a selecionada fica em destaque. */
    Button aba(String valor, boolean ativa, View.OnClickListener aoTocar) {
        Button b = botaoBase(valor, aoTocar);
        b.setTextSize(13);
        b.setPadding(dp(4), 0, dp(4), 0);
        b.setTextColor(ativa ? INK : MUT);
        b.setBackground(caixa(ativa ? SURFACE : Color.TRANSPARENT, ativa ? LINE : 0, 9));
        b.setSelected(ativa);
        return b;
    }
}
