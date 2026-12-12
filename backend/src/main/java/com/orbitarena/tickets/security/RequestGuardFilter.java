package com.orbitarena.tickets.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * First line of defence for every /api request:
 *  - POST bodies must be JSON and small (stops oversized / odd payloads)
 *  - per-IP rate limits, overall and stricter ones for holding, booking and lookups
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 10)
public class RequestGuardFilter extends OncePerRequestFilter {
    public static final String CLIENT_IP_ATTR = "clientIp";
    private static final long WINDOW_MS = 60_000;
    private static final long MAX_BODY_BYTES = 4_096;
    private static final int MAX_TRACKED = 50_000;

    /** requests per minute per IP */
    private static final Map<String, Integer> LIMITS = Map.of(
            "all", 120,
            "hold", 10,
            "book", 6,
            "lookup", 8,
            "release", 30);

    private record Window(long start, AtomicInteger count) {}

    private final ConcurrentHashMap<String, Window> windows = new ConcurrentHashMap<>();
    private final ClientIpResolver ipResolver;
    private final AllowedOrigins origins;

    public RequestGuardFilter(ClientIpResolver ipResolver, AllowedOrigins origins) {
        this.ipResolver = ipResolver;
        this.origins = origins;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest req) {
        return !req.getRequestURI().startsWith("/api/") || "/api/health".equals(req.getRequestURI());
    }

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {
        String method = req.getMethod();
        String path = req.getRequestURI();

        if ("POST".equals(method)) {
            String ct = req.getContentType();
            if (ct == null || !ct.toLowerCase().startsWith("application/json")) {
                reject(req, res, 415, "Content-Type must be application/json");
                return;
            }
            long len = req.getContentLengthLong();
            if (len < 0 || len > MAX_BODY_BYTES) {
                reject(req, res, 413, "Request body too large");
                return;
            }
        }

        String ip = ipResolver.resolve(req);
        req.setAttribute(CLIENT_IP_ATTR, ip);

        if (!"OPTIONS".equals(method)) {
            String bucket = bucketFor(method, path);
            if (!allow(ip, "all") || (bucket != null && !allow(ip, bucket))) {
                res.setHeader("Retry-After", "60");
                reject(req, res, 429, "Too many requests. Please wait a minute and try again.");
                return;
            }
        }
        chain.doFilter(req, res);
    }

    private static String bucketFor(String method, String path) {
        if ("POST".equals(method) && path.endsWith("/holds")) return "hold";
        if ("POST".equals(method) && path.equals("/api/bookings")) return "book";
        if ("POST".equals(method) && path.equals("/api/bookings/lookup")) return "lookup";
        if ("DELETE".equals(method) && path.startsWith("/api/holds/")) return "release";
        return null;
    }

    private boolean allow(String ip, String bucket) {
        long now = System.currentTimeMillis();
        if (windows.size() > MAX_TRACKED) {
            windows.entrySet().removeIf(e -> now - e.getValue().start() > WINDOW_MS);
        }
        Window w = windows.compute(bucket + "|" + ip, (k, old) ->
                old == null || now - old.start() > WINDOW_MS ? new Window(now, new AtomicInteger()) : old);
        return w.count().incrementAndGet() <= LIMITS.get(bucket);
    }

    private void reject(HttpServletRequest req, HttpServletResponse res, int status, String message) throws IOException {
        // Add CORS headers so the browser shows our message instead of a generic CORS error.
        String allowed = origins.check(req.getHeader("Origin"));
        if (allowed != null) {
            res.setHeader("Access-Control-Allow-Origin", allowed);
            res.setHeader("Vary", "Origin");
        }
        res.setStatus(status);
        res.setContentType("application/json");
        res.getWriter().write("{\"message\":\"" + message + "\"}");
    }
}
