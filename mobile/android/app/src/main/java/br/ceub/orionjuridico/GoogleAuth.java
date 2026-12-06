package br.ceub.orionjuridico;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;

/**
 * Login com Google (OAuth 2.0 Authorization Code + PKCE) sem dependências externas.
 *
 * <p>Fluxo: abre o navegador do aparelho em accounts.google.com, recebe o código no esquema
 * {@code com.googleusercontent.apps.<id>:/oauth2redirect}, troca o código por um {@code id_token}
 * direto no endpoint do Google (cliente público, sem client secret) e lê apenas nome e e-mail.
 *
 * <p>O Client ID (tipo "Android" no Google Cloud) vem de {@link BuildConfig#GOOGLE_CLIENT_ID}; nunca é
 * commitado. O id_token vem direto do endpoint TLS do Google (sem passar por terceiros), por isso a assinatura
 * não é verificada no cliente; validamos aud, iss, exp e nonce. Não enviamos o token a nenhum backend.
 */
final class GoogleAuth {

    static final class Perfil {
        final String nome;
        final String email;

        Perfil(String nome, String email) {
            this.nome = nome;
            this.email = email;
        }
    }

    private static final String AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
    private static final String TOKEN_URL = "https://oauth2.googleapis.com/token";
    private static final String PREF_VERIFIER = "pkce_verifier";
    private static final String PREF_STATE = "pkce_state";
    private static final String PREF_NONCE = "pkce_nonce";

    private GoogleAuth() {
    }

    static boolean configurado() {
        return clientId().endsWith(".apps.googleusercontent.com");
    }

    private static String clientId() {
        return BuildConfig.GOOGLE_CLIENT_ID;
    }

    /** Esquema reverso do Client ID: "123-abc.apps.googleusercontent.com" -> "com.googleusercontent.apps.123-abc". */
    static String redirectScheme() {
        String id = clientId();
        String sufixo = ".apps.googleusercontent.com";
        String base = id.endsWith(sufixo) ? id.substring(0, id.length() - sufixo.length()) : id;
        return "com.googleusercontent.apps." + base;
    }

    private static String redirectUri() {
        return redirectScheme() + ":/oauth2redirect";
    }

    /** Abre o navegador para o consentimento. O resultado chega em {@link #concluir} via onNewIntent/onCreate. */
    static void iniciar(Activity activity, android.content.SharedPreferences prefs) {
        String verifier = aleatorio(48);
        String state = aleatorio(16);
        String nonce = aleatorio(16);
        prefs.edit().putString(PREF_VERIFIER, verifier).putString(PREF_STATE, state).putString(PREF_NONCE, nonce).apply();

        Uri uri = Uri.parse(AUTH_URL).buildUpon()
                .appendQueryParameter("client_id", clientId())
                .appendQueryParameter("redirect_uri", redirectUri())
                .appendQueryParameter("response_type", "code")
                .appendQueryParameter("scope", "openid email profile")
                .appendQueryParameter("code_challenge", desafio(verifier))
                .appendQueryParameter("code_challenge_method", "S256")
                .appendQueryParameter("state", state)
                .appendQueryParameter("nonce", nonce)
                .build();
        activity.startActivity(new Intent(Intent.ACTION_VIEW, uri));
    }

    /** Retorna true se o intent é o redirecionamento do OAuth deste app. */
    static boolean ehRedirecionamento(Intent intent) {
        Uri data = intent == null ? null : intent.getData();
        return data != null && redirectScheme().equals(data.getScheme());
    }

    /**
     * Valida o state, troca o código por tokens e devolve o perfil. Bloqueia (rede): chamar fora da thread de UI.
     *
     * @throws IOException em qualquer falha (usuário cancelou, state inválido, rede, resposta inesperada)
     */
    static Perfil concluir(Intent intent, android.content.SharedPreferences prefs) throws IOException {
        Uri data = intent.getData();
        String verifier = prefs.getString(PREF_VERIFIER, null);
        String stateEsperado = prefs.getString(PREF_STATE, null);
        String nonceEsperado = prefs.getString(PREF_NONCE, null);
        prefs.edit().remove(PREF_VERIFIER).remove(PREF_STATE).remove(PREF_NONCE).apply();

        if (data == null || verifier == null || stateEsperado == null || nonceEsperado == null) throw new IOException("Sessão de login inválida");
        if (data.getQueryParameter("error") != null) throw new IOException("Login cancelado");
        if (!stateEsperado.equals(data.getQueryParameter("state"))) throw new IOException("Resposta de login inválida");
        String code = data.getQueryParameter("code");
        if (code == null) throw new IOException("Resposta de login sem código");

        String corpo = "client_id=" + enc(clientId())
                + "&code=" + enc(code)
                + "&code_verifier=" + enc(verifier)
                + "&grant_type=authorization_code"
                + "&redirect_uri=" + enc(redirectUri());

        HttpURLConnection c = (HttpURLConnection) new URL(TOKEN_URL).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(15000);
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
        try (OutputStream os = c.getOutputStream()) {
            os.write(corpo.getBytes(StandardCharsets.UTF_8));
        }
        if (c.getResponseCode() != 200) throw new IOException("Falha ao validar o login (" + c.getResponseCode() + ")");

        try {
            JSONObject resp = new JSONObject(ler(c.getInputStream()));
            String[] partes = resp.getString("id_token").split("\\.");
            if (partes.length < 2) throw new IOException("id_token inválido");
            byte[] payload = Base64.decode(partes[1], Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
            JSONObject claims = new JSONObject(new String(payload, StandardCharsets.UTF_8));
            String iss = claims.optString("iss");
            if (!clientId().equals(claims.optString("aud"))) throw new IOException("id_token de outro aplicativo");
            if (!"https://accounts.google.com".equals(iss) && !"accounts.google.com".equals(iss)) throw new IOException("id_token de emissor inesperado");
            if (claims.optLong("exp") * 1000L < System.currentTimeMillis()) throw new IOException("id_token expirado");
            if (!nonceEsperado.equals(claims.optString("nonce"))) throw new IOException("id_token com nonce inválido");
            String email = claims.getString("email");
            String nome = claims.optString("name", email);
            return new Perfil(nome, email);
        } catch (JSONException | IllegalArgumentException e) {
            throw new IOException("Resposta de login inesperada", e);
        }
    }

    // ---------------------------------------------------------------- util

    private static String aleatorio(int bytes) {
        byte[] b = new byte[bytes];
        new SecureRandom().nextBytes(b);
        return Base64.encodeToString(b, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }

    private static String desafio(String verifier) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII));
            return Base64.encodeToString(hash, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String enc(String v) throws IOException {
        return URLEncoder.encode(v, "UTF-8");
    }

    private static String ler(InputStream in) throws IOException {
        StringBuilder sb = new StringBuilder();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String linha;
            while ((linha = r.readLine()) != null) sb.append(linha);
        }
        return sb.toString();
    }
}
