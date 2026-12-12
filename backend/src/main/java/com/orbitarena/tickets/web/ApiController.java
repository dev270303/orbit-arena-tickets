package com.orbitarena.tickets.web;

import com.orbitarena.tickets.layout.StadiumLayout;
import com.orbitarena.tickets.security.RequestGuardFilter;
import com.orbitarena.tickets.security.TurnstileVerifier;
import com.orbitarena.tickets.service.BookingService;
import com.orbitarena.tickets.web.Dtos.BookingRequest;
import com.orbitarena.tickets.web.Dtos.BookingResponse;
import com.orbitarena.tickets.web.Dtos.HoldRequest;
import com.orbitarena.tickets.web.Dtos.HoldResponse;
import com.orbitarena.tickets.web.Dtos.LookupRequest;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
public class ApiController {

    private final BookingService service;
    private final TurnstileVerifier turnstile;

    public ApiController(BookingService service, TurnstileVerifier turnstile) {
        this.service = service;
        this.turnstile = turnstile;
    }

    private static String clientIp(HttpServletRequest http) {
        Object ip = http.getAttribute(RequestGuardFilter.CLIENT_IP_ATTR);
        return ip != null ? ip.toString() : http.getRemoteAddr();
    }

    @GetMapping("/")
    public Map<String, Object> root() {
        return Map.of("service", "Orbit Arena Ticketing API", "health", "/api/health");
    }

    /** Used by uptime pingers. Deliberately does not touch the database. */
    @GetMapping("/api/health")
    public Map<String, Object> health() {
        return Map.of("status", "ok", "time", System.currentTimeMillis());
    }

    @GetMapping("/api/events/{id}")
    public Map<String, Object> event(@PathVariable long id) {
        service.requireEvent(id);
        List<Map<String, Object>> sections = StadiumLayout.sections().stream()
                .map(s -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("code", s.code());
                    m.put("tier", s.tier());
                    m.put("index", s.index());
                    m.put("price", s.price());
                    return m;
                })
                .toList();
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("event", service.eventInfo());
        body.put("tiers", StadiumLayout.TIERS);
        body.put("sections", sections);
        body.put("holdMinutes", service.holdMinutes());
        return body;
    }

    @GetMapping("/api/events/{id}/status")
    public Map<String, Object> status(@PathVariable long id) {
        service.requireEvent(id);
        return Map.of("sections", service.sectionStatus(), "serverTime", System.currentTimeMillis());
    }

    @PostMapping("/api/events/{id}/holds")
    public HoldResponse hold(@PathVariable long id, @Valid @RequestBody HoldRequest req, HttpServletRequest http) {
        service.requireEvent(id);
        String ip = clientIp(http);
        turnstile.verify(req.turnstileToken(), ip, "hold");
        return service.hold(req.seats(), ip);
    }

    @DeleteMapping("/api/holds/{token}")
    public Map<String, Object> release(@PathVariable String token) {
        return Map.of("released", service.release(token));
    }

    @PostMapping("/api/bookings")
    public BookingResponse book(@Valid @RequestBody BookingRequest req) {
        return service.book(req.holdToken(), req.name().trim().replaceAll("\\s+", " "), req.email().trim());
    }

    @PostMapping("/api/bookings/lookup")
    public BookingResponse lookup(@Valid @RequestBody LookupRequest req) {
        return service.lookup(req.code(), req.email().trim());
    }
}
