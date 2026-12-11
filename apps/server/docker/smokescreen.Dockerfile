# Stripe's Smokescreen v1.0.1, built from its tagged commit: the only container that reaches the internet,
# and the second SSRF layer.
FROM golang:1.26-bookworm@sha256:3b99e9aac875be108f84977411858dff8155b1ee26f154a4c025139f7b3353ff AS build
ARG COMMIT=b464c02dc079a541730affa3912dc1252618478f
RUN git clone https://github.com/stripe/smokescreen.git /src && git -C /src checkout "$COMMIT"
WORKDIR /src
RUN CGO_ENABLED=0 go build -mod=vendor -trimpath -o /smokescreen .

FROM gcr.io/distroless/static:nonroot@sha256:e2e927ec666bae08560abb3c55d0659eceabb657f56b6782ab500a9fc7f555e3
COPY --from=build /smokescreen /smokescreen
USER 65532:65532
EXPOSE 4750
ENTRYPOINT ["/smokescreen"]
