package com.fuf.sovereign;

import java.util.Locale;

/**
 * Low-level IPv4 / IPv6 / UDP / DNS Wire Protocol Parser & Builder.
 * Handles real kernel TUN packet headers, RFC 1035 DNS QNAME decoding,
 * sinkhole response synthesis (0.0.0.0 / :: / NODATA), and exact IP/UDP checksums.
 */
public final class DnsPacketUtils {

    public static final int QTYPE_A = 1;
    public static final int QTYPE_CNAME = 5;
    public static final int QTYPE_AAAA = 28;
    public static final int QTYPE_SVCB = 64;
    public static final int QTYPE_HTTPS = 65;

    public static class DnsQuestion {
        public final String qName;
        public final int qType;
        public final int qClass;
        public final int questionEndOffset;

        public DnsQuestion(String qName, int qType, int qClass, int questionEndOffset) {
            this.qName = qName;
            this.qType = qType;
            this.qClass = qClass;
            this.questionEndOffset = questionEndOffset;
        }
    }

    private DnsPacketUtils() {}

    /**
     * Parses the Question section of a raw DNS query packet (RFC 1035).
     */
    public static DnsQuestion parseQuestion(byte[] dns, int offset, int length) {
        if (dns == null || length < 12 || offset + 12 > dns.length) {
            return null;
        }
        int end = offset + length;
        int qdCount = ((dns[offset + 4] & 0xFF) << 8) | (dns[offset + 5] & 0xFF);
        if (qdCount < 1) {
            return null;
        }

        int pos = offset + 12;
        StringBuilder name = new StringBuilder();
        int jumps = 0;
        int returnPos = -1;

        while (pos < end && jumps < 16) {
            int labelLen = dns[pos] & 0xFF;
            if (labelLen == 0) {
                pos++;
                break;
            }
            if ((labelLen & 0xC0) == 0xC0) {
                if (pos + 1 >= end) return null;
                int pointer = ((labelLen & 0x3F) << 8) | (dns[pos + 1] & 0xFF);
                if (returnPos == -1) {
                    returnPos = pos + 2;
                }
                pos = offset + pointer;
                jumps++;
                continue;
            }
            if (labelLen > 63) {
                return null;
            }
            pos++;
            if (pos + labelLen > end) {
                return null;
            }
            if (name.length() > 0) {
                name.append('.');
            }
            for (int i = 0; i < labelLen; i++) {
                name.append((char) (dns[pos + i] & 0xFF));
            }
            pos += labelLen;
        }

        if (returnPos != -1) {
            pos = returnPos;
        }
        if (pos + 4 > end) {
            return null;
        }

        int qType = ((dns[pos] & 0xFF) << 8) | (dns[pos + 1] & 0xFF);
        int qClass = ((dns[pos + 2] & 0xFF) << 8) | (dns[pos + 3] & 0xFF);
        int questionEndOffset = (pos + 4) - offset;

        return new DnsQuestion(name.toString().toLowerCase(Locale.ROOT), qType, qClass, questionEndOffset);
    }

    /**
     * Synthesizes a valid RFC 1035 DNS sinkhole response:
     * - A (1) -> 0.0.0.0 (TTL 60s)
     * - AAAA (28) -> :: (TTL 60s)
     * - Other types (e.g. HTTPS/SVCB) -> NOERROR with 0 answers (NODATA)
     */
    public static byte[] buildSinkholeResponse(byte[] dnsQuery, int dnsOffset, int dnsLength, DnsQuestion question) {
        int qEnd = Math.min(dnsLength, question != null ? question.questionEndOffset : dnsLength);
        int qType = question != null ? question.qType : QTYPE_A;
        int qClass = question != null ? question.qClass : 1;

        boolean answerA = (qType == QTYPE_A && qClass == 1 && qEnd >= 17);
        boolean answerAAAA = (qType == QTYPE_AAAA && qClass == 1 && qEnd >= 17);

        int answerLen = answerA ? 16 : (answerAAAA ? 28 : 0);
        byte[] resp = new byte[qEnd + answerLen];

        // Copy Transaction ID + Question section
        System.arraycopy(dnsQuery, dnsOffset, resp, 0, qEnd);

        // Set QR=1 (Response), preserve RD bit, set RA=1, RCODE=0 (NOERROR)
        byte rdBit = (byte) (dnsQuery[dnsOffset + 2] & 0x01);
        resp[2] = (byte) (0x80 | rdBit);
        resp[3] = (byte) 0x80;

        // QDCOUNT = 1, ANCOUNT = 1 (if A/AAAA) else 0, NSCOUNT = 0, ARCOUNT = 0
        resp[4] = 0x00;
        resp[5] = 0x01;
        resp[6] = 0x00;
        resp[7] = (byte) ((answerA || answerAAAA) ? 0x01 : 0x00);
        resp[8] = 0x00;
        resp[9] = 0x00;
        resp[10] = 0x00;
        resp[11] = 0x00;

        if (answerA || answerAAAA) {
            int p = qEnd;
            // Name pointer to offset 12 (0xC00C)
            resp[p++] = (byte) 0xC0;
            resp[p++] = 0x0C;
            // TYPE
            resp[p++] = 0x00;
            resp[p++] = (byte) (answerA ? 0x01 : 0x1C);
            // CLASS IN (1)
            resp[p++] = 0x00;
            resp[p++] = 0x01;
            // TTL = 60 seconds
            resp[p++] = 0x00;
            resp[p++] = 0x00;
            resp[p++] = 0x00;
            resp[p++] = 0x3C;
            if (answerA) {
                // RDLENGTH = 4, RDATA = 0.0.0.0
                resp[p++] = 0x00;
                resp[p++] = 0x04;
                resp[p++] = 0x00;
                resp[p++] = 0x00;
                resp[p++] = 0x00;
                resp[p] = 0x00;
            } else {
                // RDLENGTH = 16, RDATA = ::
                resp[p++] = 0x00;
                resp[p++] = 0x10;
            }
        }
        return resp;
    }

    /**
     * Wraps a DNS response payload inside a valid IPv4/UDP packet addressed back to the original client.
     */
    public static byte[] wrapUdpResponseIPv4(byte[] reqPacket, int ihl, byte[] dnsResponse) {
        int udpLen = 8 + dnsResponse.length;
        int totalLen = 20 + udpLen;
        byte[] pkt = new byte[totalLen];

        // IPv4 Header (20 bytes)
        pkt[0] = 0x45; // Version 4, IHL 5 (20 bytes)
        pkt[1] = 0x00;
        pkt[2] = (byte) ((totalLen >> 8) & 0xFF);
        pkt[3] = (byte) (totalLen & 0xFF);
        pkt[4] = reqPacket[4];
        pkt[5] = reqPacket[5];
        pkt[6] = 0x40; // Don't Fragment
        pkt[7] = 0x00;
        pkt[8] = 64;   // TTL
        pkt[9] = 17;   // Protocol: UDP
        pkt[10] = 0;
        pkt[11] = 0;

        // Swap Source IP (12..15) <-> Dest IP (16..19)
        System.arraycopy(reqPacket, 16, pkt, 12, 4);
        System.arraycopy(reqPacket, 12, pkt, 16, 4);

        // Compute IPv4 Header Checksum
        int ipChecksum = computeChecksum(pkt, 0, 20);
        pkt[10] = (byte) ((ipChecksum >> 8) & 0xFF);
        pkt[11] = (byte) (ipChecksum & 0xFF);

        // UDP Header (8 bytes) - swap Source Port <-> Dest Port
        pkt[20] = reqPacket[ihl + 2];
        pkt[21] = reqPacket[ihl + 3];
        pkt[22] = reqPacket[ihl];
        pkt[23] = reqPacket[ihl + 1];
        pkt[24] = (byte) ((udpLen >> 8) & 0xFF);
        pkt[25] = (byte) (udpLen & 0xFF);
        pkt[26] = 0;
        pkt[27] = 0;

        System.arraycopy(dnsResponse, 0, pkt, 28, dnsResponse.length);

        int udpChecksum = computeUdpIPv4Checksum(pkt, 12, 16, 20, udpLen);
        pkt[26] = (byte) ((udpChecksum >> 8) & 0xFF);
        pkt[27] = (byte) (udpChecksum & 0xFF);

        return pkt;
    }

    /**
     * Wraps a DNS response payload inside a valid IPv6/UDP packet addressed back to the original client.
     */
    public static byte[] wrapUdpResponseIPv6(byte[] reqPacket, byte[] dnsResponse) {
        int udpLen = 8 + dnsResponse.length;
        int totalLen = 40 + udpLen;
        byte[] pkt = new byte[totalLen];

        // IPv6 Header (40 bytes)
        pkt[0] = 0x60;
        pkt[1] = 0x00;
        pkt[2] = 0x00;
        pkt[3] = 0x00;
        pkt[4] = (byte) ((udpLen >> 8) & 0xFF);
        pkt[5] = (byte) (udpLen & 0xFF);
        pkt[6] = 17;   // Next Header: UDP
        pkt[7] = 64;   // Hop Limit

        // Swap Source IPv6 (8..23) <-> Dest IPv6 (24..39)
        System.arraycopy(reqPacket, 24, pkt, 8, 16);
        System.arraycopy(reqPacket, 8, pkt, 24, 16);

        // UDP Header (bytes 40..47)
        pkt[40] = reqPacket[42];
        pkt[41] = reqPacket[43];
        pkt[42] = reqPacket[40];
        pkt[43] = reqPacket[41];
        pkt[44] = (byte) ((udpLen >> 8) & 0xFF);
        pkt[45] = (byte) (udpLen & 0xFF);
        pkt[46] = 0;
        pkt[47] = 0;

        System.arraycopy(dnsResponse, 0, pkt, 48, dnsResponse.length);

        int udpChecksum = computeUdpIPv6Checksum(pkt, 8, 24, 40, udpLen);
        pkt[46] = (byte) ((udpChecksum >> 8) & 0xFF);
        pkt[47] = (byte) (udpChecksum & 0xFF);

        return pkt;
    }

    private static int computeChecksum(byte[] buf, int offset, int length) {
        long sum = 0;
        int i = offset;
        int end = offset + length;
        while (i + 1 < end) {
            sum += ((buf[i] & 0xFF) << 8) | (buf[i + 1] & 0xFF);
            i += 2;
        }
        if (i < end) {
            sum += (buf[i] & 0xFF) << 8;
        }
        while ((sum >> 16) != 0) {
            sum = (sum & 0xFFFF) + (sum >> 16);
        }
        return (int) (~sum & 0xFFFF);
    }

    private static int computeUdpIPv4Checksum(byte[] pkt, int srcOff, int dstOff, int udpOff, int udpLen) {
        long sum = 0;
        for (int i = 0; i < 4; i += 2) {
            sum += ((pkt[srcOff + i] & 0xFF) << 8) | (pkt[srcOff + i + 1] & 0xFF);
            sum += ((pkt[dstOff + i] & 0xFF) << 8) | (pkt[dstOff + i + 1] & 0xFF);
        }
        sum += 17;
        sum += udpLen;

        int i = udpOff;
        int end = udpOff + udpLen;
        while (i + 1 < end) {
            sum += ((pkt[i] & 0xFF) << 8) | (pkt[i + 1] & 0xFF);
            i += 2;
        }
        if (i < end) {
            sum += (pkt[i] & 0xFF) << 8;
        }
        while ((sum >> 16) != 0) {
            sum = (sum & 0xFFFF) + (sum >> 16);
        }
        int res = (int) (~sum & 0xFFFF);
        return res == 0 ? 0xFFFF : res;
    }

    private static int computeUdpIPv6Checksum(byte[] pkt, int srcOff, int dstOff, int udpOff, int udpLen) {
        long sum = 0;
        for (int i = 0; i < 16; i += 2) {
            sum += ((pkt[srcOff + i] & 0xFF) << 8) | (pkt[srcOff + i + 1] & 0xFF);
            sum += ((pkt[dstOff + i] & 0xFF) << 8) | (pkt[dstOff + i + 1] & 0xFF);
        }
        sum += (udpLen >> 16) & 0xFFFF;
        sum += udpLen & 0xFFFF;
        sum += 17;

        int i = udpOff;
        int end = udpOff + udpLen;
        while (i + 1 < end) {
            sum += ((pkt[i] & 0xFF) << 8) | (pkt[i + 1] & 0xFF);
            i += 2;
        }
        if (i < end) {
            sum += (pkt[i] & 0xFF) << 8;
        }
        while ((sum >> 16) != 0) {
            sum = (sum & 0xFFFF) + (sum >> 16);
        }
        int res = (int) (~sum & 0xFFFF);
        return res == 0 ? 0xFFFF : res;
    }
}
