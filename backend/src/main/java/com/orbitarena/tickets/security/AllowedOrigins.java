package com.orbitarena.tickets.security;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.cors.CorsConfiguration;

import java.util.Arrays;
import java.util.List;

/** The list of websites allowed to call this API from a browser (CORS). */
@Component
public class AllowedOrigins {
    private static final Logger log = LoggerFactory.getLogger(AllowedOrigins.class);

    private final List<String> patterns;
    private final CorsConfiguration config = new CorsConfiguration();

    public AllowedOrigins(@Value("${app.cors.allowed-origins}") String raw) {
        this.patterns = Arrays.stream(raw.split(","))
                .map(String::trim)
                .map(o -> o.endsWith("/") ? o.substring(0, o.length() - 1) : o)
                .filter(o -> !o.isEmpty())
                .toList();
        config.setAllowedOriginPatterns(patterns);
        if (patterns.contains("*")) {
            log.warn("CORS_ORIGINS is '*': any website can call this API. Set it to your site's origin in production.");
        }
    }

    public List<String> patterns() {
        return patterns;
    }

    /** Returns the origin to echo back if it's allowed, otherwise null. */
    public String check(String origin) {
        return origin == null ? null : config.checkOrigin(origin);
    }
}
