# The build folder holds the binary as <system>/<processor>/kladodraw.
FROM docker.io/library/alpine:3.25.1@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS certificates

FROM scratch
COPY --from=certificates /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY LICENSE THIRD_PARTY_NOTICES.md /licenses/
ARG TARGETPLATFORM
COPY $TARGETPLATFORM/kladodraw /

# There is no /drawings and no /data on purpose. Work that is saved inside a
# container is lost with it, so both have to be mounted.
ENV HOME=/drawings XDG_CONFIG_HOME=/data
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/kladodraw", "--listen=0.0.0.0", "--port=8080", "--no-browser"]
