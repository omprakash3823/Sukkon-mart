plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}
android {
    namespace = "com.sukoonmart.core"
    compileSdk = 36
    defaultConfig {
        minSdk = 26
        buildConfigField("String", "API_URL", "\"${providers.gradleProperty("sukoon.apiUrl").get()}\"")
    }
    buildFeatures { compose = true; buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
}
kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }
dependencies {
    api(platform(libs.compose.bom))
    api(libs.compose.material3)
    api(libs.compose.icons)
    api(libs.activity.compose)
    api(libs.core.ktx)
    api(libs.navigation.compose)
    api(libs.lifecycle.viewmodel.compose)
    api(libs.lifecycle.runtime.compose)
    api(libs.retrofit)
    api(libs.okhttp)
    api(libs.serialization.json)
    api(libs.coil.compose)
    implementation(libs.retrofit.json)
    implementation(libs.coil.okhttp)
}
