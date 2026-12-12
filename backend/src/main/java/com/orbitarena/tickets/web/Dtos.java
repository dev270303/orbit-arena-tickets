package com.orbitarena.tickets.web;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import java.util.List;

/**
 * Request/response bodies. Every field from the client is validated strictly:
 * anything unexpected is rejected before it reaches the database.
 */
public final class Dtos {
    private Dtos() {}

    public record SeatRef(
            @NotBlank @Pattern(regexp = "^[12][0-9]{2}$", message = "invalid section") String section,
            @Min(1) @Max(50) int row,
            @Min(1) @Max(60) int seat) {}

    public record HoldRequest(
            @NotEmpty(message = "Pick at least one seat")
            @Size(max = 6, message = "You can hold up to 6 seats")
            List<@Valid SeatRef> seats,
            @Size(max = 2048) String turnstileToken) {}

    public record HoldResponse(String holdToken, long expiresAt, int total) {}

    public record BookingRequest(
            @NotBlank @Pattern(regexp = "^[0-9a-f-]{36}$", message = "invalid hold") String holdToken,
            @NotBlank @Pattern(regexp = "^[\\p{L}\\p{M} .'-]{2,100}$", message = "use letters, spaces, . ' or - only") String name,
            @NotBlank @Email @Size(max = 150) @Pattern(regexp = "^[^\\s<>\"']+$", message = "invalid email") String email) {}

    public record LookupRequest(
            @NotBlank @Pattern(regexp = "^OA-[A-Z0-9]{8}$", message = "invalid booking code") String code,
            @NotBlank @Email @Size(max = 150) String email) {}

    public record BookedSeat(String section, int row, int seat, int price) {}

    public record BookingResponse(
            String code, String name, String email, int total, long createdAt, List<BookedSeat> seats) {}
}
