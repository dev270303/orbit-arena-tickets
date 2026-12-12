package com.orbitarena.tickets.config;

import com.orbitarena.tickets.security.AllowedOrigins;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** Lets only your front end (e.g. https://yourname.github.io) call this API from a browser. */
@Configuration
public class CorsConfig implements WebMvcConfigurer {

    private final AllowedOrigins origins;

    public CorsConfig(AllowedOrigins origins) {
        this.origins = origins;
    }

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        registry.addMapping("/api/**")
                .allowedOriginPatterns(origins.patterns().toArray(String[]::new))
                .allowedMethods("GET", "POST", "DELETE", "OPTIONS")
                .allowedHeaders("Content-Type", "Accept")
                .allowCredentials(false)
                .maxAge(3600);
    }
}
