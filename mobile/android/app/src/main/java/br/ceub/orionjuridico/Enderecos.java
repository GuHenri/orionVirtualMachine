package br.ceub.orionjuridico;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/**
 * Regras de endereço da área "Sistema": o que abre dentro do app, o que vai para o navegador e o que é bloqueado.
 * Java puro (sem Android) para poder ser conferido fora do aparelho.
 */
final class Enderecos {

    enum Destino { INTERNO, NAVEGADOR, BLOQUEADO }

    private Enderecos() {
    }

    /**
     * Valida o endereço do Orion definido na compilação. Só HTTPS; no APK de debug também HTTP para a própria máquina
     * de desenvolvimento (10.0.2.2 é o computador visto de dentro do emulador).
     *
     * @return o endereço sem barra no final, ou null se não puder ser usado.
     */
    static String base(String url, boolean debug) {
        URI u = ler(url == null ? "" : url.trim());
        if (u == null || u.getHost() == null || u.getRawUserInfo() != null) return null;
        String esquema = minusculo(u.getScheme());
        String host = minusculo(u.getHost());
        boolean local = host.equals("10.0.2.2") || host.equals("localhost") || host.equals("127.0.0.1");
        if (!esquema.equals("https") && !(debug && local && esquema.equals("http"))) return null;
        return esquema + "://" + host + (u.getPort() < 0 ? "" : ":" + u.getPort());
    }

    /** Interno somente com o mesmo esquema, host e porta do Orion. */
    static Destino classificar(String base, String url) {
        if (url == null) return Destino.BLOQUEADO;
        String inicio = url.toLowerCase(Locale.ROOT);
        if (inicio.startsWith("mailto:") || inicio.startsWith("tel:")) return Destino.NAVEGADOR;
        if (!inicio.startsWith("https://") && !inicio.startsWith("http://")) return Destino.BLOQUEADO;
        URI alvo = ler(url);
        URI orion = ler(base);
        // Endereço web que não dá para interpretar com segurança nunca abre dentro do app.
        if (alvo == null || orion == null || alvo.getHost() == null || alvo.getRawUserInfo() != null) return Destino.NAVEGADOR;
        boolean mesmo = minusculo(alvo.getScheme()).equals(minusculo(orion.getScheme()))
                && minusculo(alvo.getHost()).equals(minusculo(orion.getHost()))
                && porta(alvo) == porta(orion);
        return mesmo ? Destino.INTERNO : Destino.NAVEGADOR;
    }

    private static int porta(URI u) {
        if (u.getPort() >= 0) return u.getPort();
        return "https".equals(minusculo(u.getScheme())) ? 443 : 80;
    }

    private static String minusculo(String v) {
        return v == null ? "" : v.toLowerCase(Locale.ROOT);
    }

    private static URI ler(String url) {
        if (url == null || url.isEmpty()) return null;
        try {
            return new URI(url);
        } catch (URISyntaxException e) {
            return null;
        }
    }
}
