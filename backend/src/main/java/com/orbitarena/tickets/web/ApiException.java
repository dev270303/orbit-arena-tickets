package com.orbitarena.tickets.web;

import org.springframework.http.HttpStatus;

import java.util.Map;

/** An error with an HTTP status and an optional extra payload sent to the client. */
public class ApiException extends RuntimeException {
    private final HttpStatus status;
    private final Map<String, Object> details;

    public ApiException(HttpStatus status, String message) {
        this(status, message, Map.of());
    }

    public ApiException(HttpStatus status, String message, Map<String, Object> details) {
        super(message);
        this.status = status;
        this.details = details;
    }

    public HttpStatus getStatus() { return status; }

    public Map<String, Object> getDetails() { return details; }
}
