plugins {
    id("com.android.application")
}

// Assinatura de release: o keystore e as senhas ficam FORA do repositório (variáveis de ambiente).
val keystorePath: String? = System.getenv("ORION_KEYSTORE")

// Client ID OAuth (tipo "Android") do Google Cloud; vem do ambiente, nunca do repositório.
val googleClientId: String = System.getenv("ORION_GOOGLE_CLIENT_ID") ?: "NAO_CONFIGURADO"
// Endereço HTTPS do Orion aberto na área "Sistema"; vem do ambiente. Vazio = só os lembretes funcionam.
val webUrl: String = System.getenv("ORION_WEB_URL") ?: ""

val googleRedirectScheme: String = "com.googleusercontent.apps." + googleClientId.removeSuffix(".apps.googleusercontent.com")

android {
    namespace = "br.ceub.orionjuridico"
    compileSdk = 36

    defaultConfig {
        applicationId = "orion.juridico"
        minSdk = 26
        targetSdk = 36
        versionCode = 7
        versionName = "0.3.4"
        buildConfigField("String", "GOOGLE_CLIENT_ID", "\"$googleClientId\"")
        buildConfigField("String", "WEB_URL", "\"$webUrl\"")
        manifestPlaceholders["googleRedirectScheme"] = googleRedirectScheme
    }

    buildFeatures {
        buildConfig = true
    }

    if (keystorePath != null) {
        signingConfigs {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("ORION_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ORION_KEY_ALIAS") ?: "orion-upload"
                keyPassword = System.getenv("ORION_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (keystorePath != null) signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
