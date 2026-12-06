package br.ceub.orionjuridico;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

/**
 * Área "Sistema": o próprio site do Orion dentro do app. Telas, permissões e regras são as do servidor; o app não
 * duplica nada. Só o domínio do Orion abre aqui dentro, sem ponte JavaScript e sem acesso a arquivos do aparelho.
 */
final class SistemaWeb {

    private final Activity activity;
    private final Tema tema;
    private final String base;
    private final Runnable aoMudarHistorico;
    private final FrameLayout raiz;
    private WebView web;
    private ProgressBar progresso;
    private LinearLayout falha;
    private TextView falhaTexto;
    private boolean falhou;

    /** @param base endereço já validado por {@link Enderecos#base}, ou null quando o app foi compilado sem ele. */
    SistemaWeb(Activity activity, Tema tema, String base, Bundle estado, Runnable aoMudarHistorico) {
        this.activity = activity;
        this.tema = tema;
        this.base = base;
        this.aoMudarHistorico = aoMudarHistorico;
        raiz = new FrameLayout(activity);
        raiz.setBackgroundColor(Tema.BG);
        if (base == null) {
            raiz.addView(aviso("Sistema não configurado", "Esta compilação não tem o endereço do Orion. Os lembretes continuam disponíveis.", false));
            return;
        }
        montar();
        if (estado == null || web.restoreState(estado) == null) web.loadUrl(base + "/mission-control");
    }

    View view() {
        return raiz;
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void montar() {
        raiz.removeAllViews();
        web = new WebView(activity);
        web.setBackgroundColor(Tema.BG);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUseWideViewPort(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new Cliente());
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int valor) {
                progresso.setProgress(valor);
                progresso.setVisibility(valor < 100 ? View.VISIBLE : View.GONE);
            }
        });
        raiz.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        progresso = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
        progresso.setMax(100);
        progresso.setContentDescription("Carregando o Orion");
        raiz.addView(progresso, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, tema.dp(4), Gravity.TOP));

        falha = aviso("Não foi possível abrir o Orion", "", true);
        falha.setVisibility(View.GONE);
        raiz.addView(falha);
    }

    private LinearLayout aviso(String titulo, String texto, boolean comBotao) {
        LinearLayout caixa = new LinearLayout(activity);
        caixa.setOrientation(LinearLayout.VERTICAL);
        caixa.setGravity(Gravity.CENTER_VERTICAL);
        caixa.setBackgroundColor(Tema.BG);
        caixa.setClickable(true);
        caixa.setPadding(tema.dp(24), tema.dp(24), tema.dp(24), tema.dp(24));
        caixa.addView(tema.titulo(titulo));
        TextView t = tema.corpo(texto);
        caixa.addView(t);
        if (comBotao) {
            falhaTexto = t;
            caixa.addView(tema.botaoPrimario("Tentar de novo", v -> web.reload()));
        }
        caixa.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        return caixa;
    }

    private void mostrarFalha(String texto) {
        falhou = true;
        falhaTexto.setText(texto);
        falha.setVisibility(View.VISIBLE);
    }

    boolean podeVoltar() {
        return web != null && web.canGoBack();
    }

    void voltar() {
        if (podeVoltar()) web.goBack();
    }

    void salvar(Bundle estado) {
        if (web != null) web.saveState(estado);
    }

    void pausar() {
        if (web == null) return;
        web.onPause();
        CookieManager.getInstance().flush();
    }

    void retomar() {
        if (web != null) web.onResume();
    }

    /** Encerra a sessão do site neste aparelho: apaga cookies, armazenamento e cache e volta ao começo. */
    void limpar() {
        CookieManager.getInstance().removeAllCookies(ok -> CookieManager.getInstance().flush());
        WebStorage.getInstance().deleteAllData();
        if (web == null) return;
        web.clearCache(true);
        web.clearHistory();
        web.loadUrl(base + "/login");
    }

    void destruir() {
        if (web == null) return;
        raiz.removeView(web);
        web.destroy();
        web = null;
    }

    private void abrirFora(Uri uri) {
        try {
            activity.startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(activity, "Nenhum aplicativo para abrir este link", Toast.LENGTH_SHORT).show();
        }
    }

    private final class Cliente extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest pedido) {
            Enderecos.Destino destino = Enderecos.classificar(base, pedido.getUrl().toString());
            if (destino == Enderecos.Destino.INTERNO) return false;
            // Só o quadro principal abre o navegador; quadros embutidos de outro domínio são ignorados.
            if (destino == Enderecos.Destino.NAVEGADOR && pedido.isForMainFrame()) abrirFora(pedido.getUrl());
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, android.graphics.Bitmap icone) {
            falhou = false;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (!falhou) falha.setVisibility(View.GONE);
        }

        @Override
        public void doUpdateVisitedHistory(WebView view, String url, boolean recarga) {
            aoMudarHistorico.run();
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest pedido, WebResourceError erro) {
            if (pedido.isForMainFrame()) mostrarFalha("Verifique a conexão com a internet e tente de novo.");
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest pedido, WebResourceResponse resposta) {
            if (pedido.isForMainFrame() && resposta.getStatusCode() >= 500) {
                mostrarFalha("O servidor está iniciando ou indisponível. Aguarde alguns instantes e tente de novo.");
            }
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler tratador, SslError erro) {
            tratador.cancel(); // Certificado inválido nunca é ignorado.
            mostrarFalha("A conexão com o servidor não é segura e foi interrompida.");
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detalhe) {
            destruir();
            montar();
            web.loadUrl(base + "/mission-control");
            return true;
        }
    }
}
