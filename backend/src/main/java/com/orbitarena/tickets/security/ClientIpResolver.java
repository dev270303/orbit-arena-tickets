package com.orbitarena.tickets.security;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.util.regex.Pattern;

/**
 * Works out the visitor's IP address for rate limiting.
 *
 * Render sits behind Cloudflare, which sets CF-Connecting-IP to the real client address.
 * X-Forwarded-For is NOT trusted from the left: Render appends to it but keeps whatever the
 * client sent, so the left-most entries can be forged. We only ever use its last entry,
 * which was added by the proxy in front of us.
 */
@Component
public class ClientIpResolver {
    private static final Pattern IP = Pattern.compile("^[0-9a-fA-F:.]{3,45}$");

    private final String trustedHeader;

    public ClientIpResolver(@Value("${app.client-ip-header:CF-Connecting-IP}") String trustedHeader) {
        this.trustedHeader = trustedHeader == null ? "" : trustedHeader.trim();
    }

    public String resolve(HttpServletRequest req) {
        if (!trustedHeader.isEmpty()) {
            String v = clean(req.getHeader(trustedHeader));
            if (v != null) return v;
        }
        String xff = req.getHeader("X-Forwarded-For");
        if (xff != null && !xff.isBlank()) {
            String[] parts = xff.split(",");
            String last = clean(parts[parts.length - 1]);
            if (last != null) return last;
        }
        String remote = clean(req.getRemoteAddr());
        return remote != null ? remote : "unknown";
    }

    private static String clean(String v) {
        if (v == null) return null;
        String s = v.trim();
        int comma = s.indexOf(',');
        if (comma >= 0) s = s.substring(0, comma).trim();
        return IP.matcher(s).matches() ? s : null;
    }
}
