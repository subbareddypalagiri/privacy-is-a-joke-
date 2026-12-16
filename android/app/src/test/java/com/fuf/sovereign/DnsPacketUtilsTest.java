package com.fuf.sovereign;

import org.junit.Test;
import java.io.ByteArrayOutputStream;
import java.util.List;
import static org.junit.Assert.*;

public class DnsPacketUtilsTest {

    private byte[] buildSampleDnsQuery(String domain, int qType) {
        String[] labels = domain.split("\\.");
        int qnameLen = 1;
        for (String l : labels) qnameLen += 1 + l.length();
        byte[] dns = new byte[12 + qnameLen + 4];
        // Tx ID 0x1234
        dns[0] = 0x12;
        dns[1] = 0x34;
        // Standard query with RD=1
        dns[2] = 0x01;
        dns[3] = 0x00;
        // QDCOUNT = 1
        dns[5] = 0x01;

        int pos = 12;
        for (String label : labels) {
            dns[pos++] = (byte) label.length();
            for (char c : label.toCharArray()) {
                dns[pos++] = (byte) c;
            }
        }
        dns[pos++] = 0x00;
        dns[pos++] = (byte) ((qType >> 8) & 0xFF);
        dns[pos++] = (byte) (qType & 0xFF);
        dns[pos++] = 0x00;
        dns[pos] = 0x01; // IN
        return dns;
    }

    @Test
    public void testParseQuestionAndSinkholeA() {
        byte[] query = buildSampleDnsQuery("ads.doubleclick.net", DnsPacketUtils.QTYPE_A);
        DnsPacketUtils.DnsQuestion q = DnsPacketUtils.parseQuestion(query, 0, query.length);
        assertNotNull(q);
        assertEquals("ads.doubleclick.net", q.qName);
        assertEquals(DnsPacketUtils.QTYPE_A, q.qType);

        byte[] resp = DnsPacketUtils.buildSinkholeResponse(query, 0, query.length, q);
        // Same txId, QR=1, ANCOUNT=1, last 4 bytes = 0.0.0.0
        assertEquals(0x12, resp[0]);
        assertEquals(0x34, resp[1]);
        assertTrue((resp[2] & 0x80) != 0);
        assertEquals(1, resp[7]);
        int n = resp.length;
        assertEquals(0, resp[n - 4]);
        assertEquals(0, resp[n - 3]);
        assertEquals(0, resp[n - 2]);
        assertEquals(0, resp[n - 1]);
    }

    @Test
    public void testSinkholeAAAAAndHttps() {
        byte[] queryAAAA = buildSampleDnsQuery("pixel.facebook.com", DnsPacketUtils.QTYPE_AAAA);
        DnsPacketUtils.DnsQuestion qAAAA = DnsPacketUtils.parseQuestion(queryAAAA, 0, queryAAAA.length);
        assertNotNull(qAAAA);
        byte[] respAAAA = DnsPacketUtils.buildSinkholeResponse(queryAAAA, 0, queryAAAA.length, qAAAA);
        assertEquals(1, respAAAA[7]);
        assertEquals(queryAAAA.length + 28, respAAAA.length);

        byte[] queryHttps = buildSampleDnsQuery("pixel.facebook.com", DnsPacketUtils.QTYPE_HTTPS);
        DnsPacketUtils.DnsQuestion qHttps = DnsPacketUtils.parseQuestion(queryHttps, 0, queryHttps.length);
        assertNotNull(qHttps);
        byte[] respHttps = DnsPacketUtils.buildSinkholeResponse(queryHttps, 0, queryHttps.length, qHttps);
        assertEquals(0, respHttps[7]); // NODATA
        assertEquals(queryHttps.length, respHttps.length);
    }

    @Test
    public void testWrapUdpIPv4SwapsAddressesAndPorts() {
        byte[] dnsQuery = buildSampleDnsQuery("criteo.com", DnsPacketUtils.QTYPE_A);
        byte[] reqPkt = new byte[28 + dnsQuery.length];
        reqPkt[0] = 0x45;
        reqPkt[9] = 17;
        // Src IP 10.111.0.2
        reqPkt[12] = 10; reqPkt[13] = 111; reqPkt[14] = 0; reqPkt[15] = 2;
        // Dst IP 10.111.0.1
        reqPkt[16] = 10; reqPkt[17] = 111; reqPkt[18] = 0; reqPkt[19] = 1;
        // Src Port 54321 -> Dst Port 53
        reqPkt[20] = (byte) 0xD4; reqPkt[21] = 0x31;
        reqPkt[22] = 0x00; reqPkt[23] = 53;
        System.arraycopy(dnsQuery, 0, reqPkt, 28, dnsQuery.length);

        DnsPacketUtils.DnsQuestion q = DnsPacketUtils.parseQuestion(reqPkt, 28, dnsQuery.length);
        byte[] respDns = DnsPacketUtils.buildSinkholeResponse(reqPkt, 28, dnsQuery.length, q);
        byte[] reply = DnsPacketUtils.wrapUdpResponseIPv4(reqPkt, 20, respDns);

        // Reply src IP should be 10.111.0.1, dst IP 10.111.0.2
        assertEquals(1, reply[15]);
        assertEquals(2, reply[19]);
        // Reply src port 53, dst port 54321
        assertEquals(53, ((reply[20] & 0xFF) << 8) | (reply[21] & 0xFF));
        assertEquals(54321, ((reply[22] & 0xFF) << 8) | (reply[23] & 0xFF));
        // Non-zero IPv4 header checksum
        assertTrue((reply[10] != 0) || (reply[11] != 0));
    }

    @Test
    public void testBuildNxdomainForCanaryDomain() {
        byte[] query = buildSampleDnsQuery("use-application-dns.net", DnsPacketUtils.QTYPE_A);
        DnsPacketUtils.DnsQuestion q = DnsPacketUtils.parseQuestion(query, 0, query.length);
        assertNotNull(q);

        byte[] resp = DnsPacketUtils.buildNxdomainResponse(query, 0, query.length, q);
        assertTrue((resp[2] & 0x80) != 0);
        assertEquals(3, resp[3] & 0x0F); // RCODE = 3 (NXDOMAIN)
        assertEquals(0, resp[7]);        // ANCOUNT = 0
    }

    @Test
    public void testExtractCnameTargetsFromWireResponse() throws Exception {
        byte[] query = buildSampleDnsQuery("metrics.shop.example", DnsPacketUtils.QTYPE_A);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(query);
        byte[] pkt = out.toByteArray();
        // Set QR=1, ANCOUNT=2
        pkt[2] = (byte) 0x81;
        pkt[3] = (byte) 0x80;
        pkt[7] = 0x02;

        ByteArrayOutputStream resp = new ByteArrayOutputStream();
        resp.write(pkt);

        // Answer 1: pointer 0xC00C -> CNAME -> "edge.criteo.net"
        byte[] cnameRdata = new byte[] {
            4, 'e', 'd', 'g', 'e',
            6, 'c', 'r', 'i', 't', 'e', 'o',
            3, 'n', 'e', 't',
            0
        };
        resp.write(new byte[] {(byte) 0xC0, 0x0C}); // NAME pointer
        resp.write(new byte[] {0x00, 0x05});        // TYPE CNAME
        resp.write(new byte[] {0x00, 0x01});        // CLASS IN
        resp.write(new byte[] {0x00, 0x00, 0x00, 0x3C}); // TTL
        resp.write(new byte[] {0x00, (byte) cnameRdata.length});
        resp.write(cnameRdata);

        // Answer 2: pointer to CNAME target offset -> A -> 1.2.3.4
        resp.write(new byte[] {(byte) 0xC0, 0x0C});
        resp.write(new byte[] {0x00, 0x01});        // TYPE A
        resp.write(new byte[] {0x00, 0x01});
        resp.write(new byte[] {0x00, 0x00, 0x00, 0x3C});
        resp.write(new byte[] {0x00, 0x04, 1, 2, 3, 4});

        byte[] fullResp = resp.toByteArray();
        List<String> targets = DnsPacketUtils.extractCnameTargets(fullResp, 0, fullResp.length);
        assertEquals(1, targets.size());
        assertEquals("edge.criteo.net", targets.get(0));
    }

    @Test
    public void testBuildDnsQueryRoundTrip() {
        byte[] query = DnsPacketUtils.buildDnsQuery("metrics.shop.example", DnsPacketUtils.QTYPE_AAAA, 0x2A4F);
        assertNotNull(query);
        int parsedTxId = ((query[0] & 0xFF) << 8) | (query[1] & 0xFF);
        assertEquals(0x2A4F, parsedTxId);
        DnsPacketUtils.DnsQuestion parsed = DnsPacketUtils.parseQuestion(query, 0, query.length);
        assertNotNull(parsed);
        assertEquals("metrics.shop.example", parsed.qName);
        assertEquals(DnsPacketUtils.QTYPE_AAAA, parsed.qType);
    }
}
