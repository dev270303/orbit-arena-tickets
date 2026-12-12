package com.orbitarena.tickets.security;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.orbitarena.tickets.web.ApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;

/**
 * Cloudflare Turnstile bot check. Enabled when TURNSTILE_SECRET is set.
 * Every hold request must carry a fresh token, verified here with Cloudflare.
 * If Cloudflare can't be reached we refuse the request (fail closed).
 */
@Component
public class TurnstileVerifier {
    private static final Logger log = LoggerFactory.getLogger(TurnstileVerifier.class);
    private static final URI SITEVERIFY = URI.create("https://challenges.cloudflare.com/turnstile/v0/siteverify");

    private final String secret;
    private final String expectedHostname;
    private final ObjectMapper mapper;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

    public TurnstileVerifier(@Value("${app.turnstile.secret:}") String secret,
                             @Value("${app.turnstile.expected-hostname:}") String expectedHostname,
                             ObjectMapper mapper) {
        this.secret = secret == null ? "" : secret.trim();
        this.expectedHostname = expectedHostname == null ? "" : expectedHostname.trim();
        this.mapper = mapper;
        if (this.secret.isEmpty()) log.warn("TURNSTILE_SECRET not set: bot protection on seat holds is OFF.");
    }

    public boolean enabled() {
        return !secret.isEmpty();
    }

    public void verify(String token, String clientIp, String expectedAction) {
        if (!enabled()) return;
        if (token == null || token.isBlank() || token.length() > 2048) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Bot check failed. Please try again.");
        }
        String form = "secret=" + enc(secret) + "&response=" + enc(token) + "&remoteip=" + enc(clientIp);
        try {
            HttpRequest req = HttpRequest.newBuilder(SITEVERIFY)
                    .timeout(Duration.ofSeconds(8))
                    .header("Content-Type", "application/x-www-form-urlencoded")
                    .POST(HttpRequest.BodyPublishers.ofString(form))
                    .build();
            HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
            JsonNode body = mapper.readTree(res.body());
            boolean ok = body.path("success").asBoolean(false)
                    && expectedAction.equals(body.path("action").asText(""))
                    && (expectedHostname.isEmpty() || expectedHostname.equalsIgnoreCase(body.path("hostname").asText("")));
            if (!ok) throw new ApiException(HttpStatus.FORBIDDEN, "Bot check failed. Please try again.");
        } catch (ApiException e) {
            throw e;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Bot check unavailable. Please try again.");
        } catch (Exception e) {
            log.warn("Turnstile verification error: {}", e.getClass().getSimpleName());
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Bot check unavailable. Please try again.");
        }
    }

    private static String enc(String s) {
        return URLEncoder.encode(s == null ? "" : s, StandardCharsets.UTF_8);
    }
}
